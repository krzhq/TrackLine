alter table public.searches
  add column gap_min_area_m2 integer not null default 100 check (gap_min_area_m2 between 10 and 100000),
  add column sector_probability_weight numeric(5,2) not null default 70 check (sector_probability_weight between 0 and 100),
  add column sector_distance_weight numeric(5,2) not null default 30 check (sector_distance_weight between 0 and 100),
  add constraint search_sector_weights_sum check (sector_probability_weight+sector_distance_weight=100);

create table public.gaps (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  area extensions.geometry(MultiPolygon,4326) not null,
  area_m2 numeric(14,2) not null check (area_m2 >= 0),
  priority numeric(6,2) not null default 0 check (priority between 0 and 100),
  status text not null default 'open' check (status in ('open','assigned','completed')),
  assigned_to uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
create index gaps_area_gist on public.gaps using gist(area);
create index gaps_search_status on public.gaps(search_id,status,priority desc);
alter table public.gaps enable row level security;
create policy "gaps_read_search_team" on public.gaps for select to authenticated using(public.is_search_member(search_id));
grant select on public.gaps to authenticated;

create or replace function public.refresh_search_gaps(p_search_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  search_area extensions.geometry(MultiPolygon,6933);
  covered_area extensions.geometry(MultiPolygon,6933);
  uncovered_area extensions.geometry(Geometry,6933);
  assigned_area extensions.geometry(Geometry,6933);
  remaining_area extensions.geometry(Geometry,6933);
  part extensions.geometry(Polygon,6933);
  min_area integer;
  total_area double precision;
  part_area double precision;
begin
  select extensions.st_transform(s.search_area,6933)::extensions.geometry(MultiPolygon,6933),s.gap_min_area_m2
  into search_area,min_area from public.searches s where s.id=p_search_id;
  if search_area is null then return; end if;
  select extensions.st_transform(c.area,6933)::extensions.geometry(MultiPolygon,6933) into covered_area
  from public.coverage c where c.search_id=p_search_id;
  if covered_area is null then uncovered_area:=search_area;
  else uncovered_area:=extensions.st_difference(search_area,covered_area); end if;
  if extensions.st_isempty(uncovered_area) then
    update public.gaps set status='completed',area_m2=0,updated_at=now()
    where search_id=p_search_id and status<>'completed';
    return;
  end if;

  -- Keep assigned work attached to its volunteer as GPS coverage grows.
  update public.gaps g set status='completed',area_m2=0,updated_at=now()
  where g.search_id=p_search_id and g.status='assigned'
    and extensions.st_area(extensions.st_intersection(extensions.st_transform(g.area,6933),uncovered_area))<min_area;
  update public.gaps g set area=extensions.st_multi(extensions.st_transform(extensions.st_intersection(extensions.st_transform(g.area,6933),uncovered_area),4326))::extensions.geometry(MultiPolygon,4326),
    area_m2=extensions.st_area(extensions.st_intersection(extensions.st_transform(g.area,6933),uncovered_area)),updated_at=now()
  where g.search_id=p_search_id and g.status='assigned'
    and extensions.st_area(extensions.st_intersection(extensions.st_transform(g.area,6933),uncovered_area))>=min_area;

  select extensions.st_unaryunion(extensions.st_collect(extensions.st_transform(g.area,6933))) into assigned_area
  from public.gaps g where g.search_id=p_search_id and g.status='assigned';
  if assigned_area is null then remaining_area:=uncovered_area;
  else remaining_area:=extensions.st_difference(uncovered_area,assigned_area); end if;
  delete from public.gaps where search_id=p_search_id and status='open';
  total_area:=greatest(extensions.st_area(remaining_area),1);

  for part in select (d.geom)::extensions.geometry(Polygon,6933)
    from extensions.st_dump(extensions.st_collectionextract(remaining_area,3)) d
  loop
    part_area:=extensions.st_area(part);
    if part_area>=min_area then
      insert into public.gaps(search_id,area,area_m2,priority,status)
      values(p_search_id,extensions.st_multi(extensions.st_transform(part,4326))::extensions.geometry(MultiPolygon,4326),part_area,
        round((100*part_area/total_area)::numeric,2),'open');
    end if;
  end loop;
end;
$$;

create or replace function public.on_coverage_changed_refresh_gaps()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.refresh_search_gaps(new.search_id);
  return new;
end;
$$;
create trigger coverage_refresh_gaps after insert or update on public.coverage
for each row execute function public.on_coverage_changed_refresh_gaps();
create or replace function public.on_search_gap_threshold_changed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.refresh_search_gaps(new.id);
  return new;
end;
$$;
create trigger search_threshold_refresh_gaps after update of gap_min_area_m2 on public.searches
for each row execute function public.on_search_gap_threshold_changed();

create or replace function public.get_search_gaps(p_search_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этому поиску'; end if;
  select jsonb_build_object('type','FeatureCollection','features',coalesce(jsonb_agg(jsonb_build_object(
    'type','Feature','geometry',extensions.st_asgeojson(g.area)::jsonb,
    'properties',jsonb_build_object('id',g.id,'area_m2',g.area_m2,'priority',g.priority,'status',g.status,'assigned_to',g.assigned_to)
  ) order by g.priority desc),'[]'::jsonb)) into result from public.gaps g where g.search_id=p_search_id and g.status<>'completed';
  return result;
end;
$$;

create or replace function public.assign_gap(p_gap_id uuid,p_user_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare target_search uuid; changed integer;
begin
  select search_id into target_search from public.gaps where id=p_gap_id and status='open';
  if target_search is null then raise exception 'Пробел уже назначен или закрыт'; end if;
  if not public.is_search_coordinator(target_search) then raise exception 'Назначать пробелы может координатор'; end if;
  if not exists(select 1 from public.search_participants where search_id=target_search and user_id=p_user_id and role='volunteer' and status='active') then raise exception 'Выбери активного волонтёра этого поиска'; end if;
  update public.gaps set assigned_to=p_user_id,status='assigned',updated_at=now() where id=p_gap_id and status='open';
  get diagnostics changed=row_count;return changed=1;
end;
$$;

create type public.prediction_profile as enum('child','dementia','medical','adult','older');
create table public.search_prediction_rules (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  profile public.prediction_profile not null,
  elapsed_min_hours integer not null check(elapsed_min_hours>=0),
  elapsed_max_hours integer check(elapsed_max_hours is null or elapsed_max_hours>elapsed_min_hours),
  radius_50_m integer not null check(radius_50_m between 100 and 100000),
  radius_75_m integer not null check(radius_75_m>radius_50_m and radius_75_m<=200000),
  radius_95_m integer not null check(radius_95_m>radius_75_m and radius_95_m<=300000),
  updated_at timestamptz not null default now(),
  unique(search_id,profile,elapsed_min_hours)
);
alter table public.search_prediction_rules enable row level security;
create policy "prediction_rules_read_team" on public.search_prediction_rules for select to authenticated using(public.is_search_member(search_id));
grant select on public.search_prediction_rules to authenticated;

create or replace function public.save_search_prediction_rule(p_search_id uuid,p_rule_id uuid,p_profile public.prediction_profile,p_elapsed_min integer,p_elapsed_max integer,p_r50 integer,p_r75 integer,p_r95 integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare saved_id uuid;
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Настраивать модель может координатор'; end if;
  if p_elapsed_min<0 or (p_elapsed_max is not null and p_elapsed_max<=p_elapsed_min) or p_r50<100 or p_r75<=p_r50 or p_r95<=p_r75 then raise exception 'Проверь интервалы времени и радиусы'; end if;
  if exists(select 1 from public.search_prediction_rules r where r.search_id=p_search_id and r.profile=p_profile and r.id is distinct from p_rule_id
      and int4range(r.elapsed_min_hours,coalesce(r.elapsed_max_hours,2147483647),'[)') && int4range(p_elapsed_min,coalesce(p_elapsed_max,2147483647),'[)')) then
    raise exception 'Интервалы времени для этого профиля пересекаются';
  end if;
  if p_rule_id is null then
    insert into public.search_prediction_rules(search_id,profile,elapsed_min_hours,elapsed_max_hours,radius_50_m,radius_75_m,radius_95_m)
    values(p_search_id,p_profile,p_elapsed_min,p_elapsed_max,p_r50,p_r75,p_r95) returning id into saved_id;
  else
    update public.search_prediction_rules set profile=p_profile,elapsed_min_hours=p_elapsed_min,elapsed_max_hours=p_elapsed_max,radius_50_m=p_r50,radius_75_m=p_r75,radius_95_m=p_r95,updated_at=now()
    where id=p_rule_id and search_id=p_search_id returning id into saved_id;
    if saved_id is null then raise exception 'Правило не найдено'; end if;
  end if;
  return saved_id;
end;
$$;

create or replace function public.delete_search_prediction_rule(p_search_id uuid,p_rule_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Удалять правила может координатор'; end if;
  delete from public.search_prediction_rules where id=p_rule_id and search_id=p_search_id;
  get diagnostics changed=row_count;return changed=1;
end;
$$;

create or replace function public.get_search_average_speed(p_search_id uuid)
returns double precision language plpgsql stable security invoker set search_path = '' as $$
declare result double precision;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этому поиску'; end if;
  select avg(speed_mps)::double precision into result from public.track_points
  where search_id=p_search_id and speed_mps between 0.3 and 2.5;
  return result;
end;
$$;

revoke all on function public.refresh_search_gaps(uuid) from public;
revoke all on function public.on_coverage_changed_refresh_gaps() from public;
revoke all on function public.on_search_gap_threshold_changed() from public;
revoke all on function public.get_search_gaps(uuid) from public;
revoke all on function public.assign_gap(uuid,uuid) from public;
revoke all on function public.save_search_prediction_rule(uuid,uuid,public.prediction_profile,integer,integer,integer,integer,integer) from public;
revoke all on function public.delete_search_prediction_rule(uuid,uuid) from public;
revoke all on function public.get_search_average_speed(uuid) from public;
grant execute on function public.get_search_gaps(uuid) to authenticated;
grant execute on function public.assign_gap(uuid,uuid) to authenticated;
grant execute on function public.save_search_prediction_rule(uuid,uuid,public.prediction_profile,integer,integer,integer,integer,integer) to authenticated;
grant execute on function public.delete_search_prediction_rule(uuid,uuid) to authenticated;
grant execute on function public.get_search_average_speed(uuid) to authenticated;

-- Existing operations receive their first computed set on migration.
do $$
declare row_data record;
begin
  for row_data in select id from public.searches loop
    perform public.refresh_search_gaps(row_data.id);
  end loop;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.gaps;
exception when duplicate_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.search_prediction_rules;
exception when duplicate_object then null;
end;
$$;
