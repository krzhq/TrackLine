-- Archive only completed searches. Public analytics expose aggregates after a minimum count.
create table public.incidents_archive (
  search_id uuid primary key references public.searches(id) on delete cascade,
  coarse_area text not null check (char_length(coarse_area) between 1 and 160),
  grid_cell text not null,
  cell_point extensions.geometry(Point,4326) not null,
  duration_min integer not null check (duration_min >= 0),
  coverage_pct numeric(5,2) not null check (coverage_pct between 0 and 100),
  completed_at timestamptz not null
);
create index incidents_archive_cell_time on public.incidents_archive(grid_cell,completed_at desc);
alter table public.incidents_archive enable row level security;
revoke all on public.incidents_archive from anon,authenticated;

create table public.city_analytics_settings (
  singleton boolean primary key default true check(singleton),
  minimum_incidents integer not null default 5 check(minimum_incidents between 2 and 100),
  updated_at timestamptz not null default now()
);
insert into public.city_analytics_settings(singleton,minimum_incidents) values(true,5);
alter table public.city_analytics_settings enable row level security;
revoke all on public.city_analytics_settings from anon,authenticated;

create table public.recommendations (
  id bigint generated always as identity primary key,
  coarse_area text not null,
  period_start date not null,
  period_end date not null,
  incident_count integer not null check(incident_count >= 2),
  recommendation text not null,
  refreshed_at timestamptz not null default now(),
  unique(coarse_area,period_start,period_end)
);
alter table public.recommendations enable row level security;
revoke all on public.recommendations from anon,authenticated;

create or replace function public.archive_completed_search()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  done_at timestamptz;
  area_point extensions.geometry(Point,4326);
  cell_key text;
  duration_value integer;
  coverage_value numeric(5,2);
begin
  if new.status not in ('found','closed') then return new; end if;
  done_at:=coalesce(new.closed_at,now());
  area_point:=extensions.st_snaptogrid(extensions.st_centroid(new.search_area),0.01)::extensions.geometry(Point,4326);
  cell_key:=round(extensions.st_x(area_point)::numeric,2)::text||':'||round(extensions.st_y(area_point)::numeric,2)::text;
  duration_value:=greatest(0,round(extract(epoch from (done_at-new.started_at))/60)::integer);
  select coalesce(round((100*extensions.st_area(extensions.st_intersection(
    extensions.st_transform(s.search_area,6933),extensions.st_transform(c.area,6933)
  ))/nullif(extensions.st_area(extensions.st_transform(s.search_area,6933)),0))::numeric,2),0)
    into coverage_value from public.searches s left join public.coverage c on c.search_id=s.id where s.id=new.id;
  insert into public.incidents_archive(search_id,coarse_area,grid_cell,cell_point,duration_min,coverage_pct,completed_at)
  values(new.id,coalesce(nullif(btrim(new.public_area),''),'Район не указан'),cell_key,area_point,duration_value,coverage_value,done_at)
  on conflict(search_id) do update set completed_at=excluded.completed_at,duration_min=excluded.duration_min,coverage_pct=excluded.coverage_pct;
  return new;
end;
$$;
create trigger archive_search_on_completion after insert or update of status,closed_at on public.searches
for each row execute function public.archive_completed_search();

create or replace function public.refresh_city_recommendations()
returns void language plpgsql security definer set search_path = '' as $$
declare minimum_value integer;
begin
  select minimum_incidents into minimum_value from public.city_analytics_settings where singleton=true;
  delete from public.recommendations;
  insert into public.recommendations(coarse_area,period_start,period_end,incident_count,recommendation)
  select a.coarse_area,current_date-interval '12 months',current_date,count(*)::integer,
    'За последние 12 месяцев в районе «'||a.coarse_area||'» завершено '||count(*)::integer||
    ' поисков. Рекомендуем проверить понятность навигации и освещение общедоступных маршрутов.'
  from public.incidents_archive a where a.completed_at>=now()-interval '12 months'
  group by a.coarse_area having count(*)>=minimum_value;
end;
$$;

create or replace function public.refresh_city_recommendations_after_archive()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.refresh_city_recommendations();
  return new;
end;
$$;
revoke all on function public.refresh_city_recommendations() from public,anon,authenticated;
revoke all on function public.refresh_city_recommendations_after_archive() from public,anon,authenticated;
create trigger refresh_city_recommendations_on_archive
after insert or update on public.incidents_archive
for each row execute function public.refresh_city_recommendations_after_archive();

create or replace function public.get_city_analytics()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; minimum_value integer;
begin
  select minimum_incidents into minimum_value from public.city_analytics_settings where singleton=true;
  select jsonb_build_object(
    'minimum_incidents',minimum_value,
    'search_count',case when count(*)>=minimum_value then count(*) else 0 end,
    'average_duration_min',case when count(*)>=minimum_value then round(avg(a.duration_min))::integer else null end,
    'average_coverage_pct',case when count(*)>=minimum_value then round(avg(a.coverage_pct),1) else null end,
    'areas',coalesce((select jsonb_agg(jsonb_build_object('coarse_area',g.coarse_area,'grid_cell',g.grid_cell,'count',g.incident_count,'lng',g.lng,'lat',g.lat)) from (
      select coarse_area,grid_cell,count(*)::integer incident_count,
        avg(extensions.st_x(cell_point)) lng,avg(extensions.st_y(cell_point)) lat
      from public.incidents_archive where completed_at>=now()-interval '12 months'
      group by coarse_area,grid_cell having count(*)>=minimum_value
    ) g),'[]'::jsonb),
    'recommendations',coalesce((select jsonb_agg(jsonb_build_object('coarse_area',r.coarse_area,'period_start',r.period_start,'period_end',r.period_end,'incident_count',r.incident_count,'recommendation',r.recommendation)) from public.recommendations r),'[]'::jsonb)
  ) into result from public.incidents_archive a where a.completed_at>=now()-interval '12 months';
  return result;
end;
$$;
revoke all on function public.get_city_analytics() from public;
grant execute on function public.get_city_analytics() to anon,authenticated;

create or replace function public.set_city_minimum_incidents(p_minimum integer)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if p_minimum not between 2 and 100 then raise exception 'Порог должен быть от 2 до 100'; end if;
  if not exists(select 1 from public.search_participants where user_id=(select auth.uid()) and status='active' and role='coordinator') then
    raise exception 'Порог может изменить координатор активного поиска';
  end if;
  update public.city_analytics_settings set minimum_incidents=p_minimum,updated_at=now() where singleton=true;
  perform public.refresh_city_recommendations();
  return p_minimum;
end;
$$;
revoke all on function public.set_city_minimum_incidents(integer) from public;
grant execute on function public.set_city_minimum_incidents(integer) to authenticated;

create or replace function public.close_search(p_search_id uuid,p_status public.search_status)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('found','closed') then raise exception 'Выбери итог: найден или поиск завершён'; end if;
  if not public.is_search_coordinator(p_search_id) then raise exception 'Закрыть поиск может координатор'; end if;
  update public.searches set status=p_status,closed_at=now(),updated_at=now() where id=p_search_id and status='active';
  if not found then raise exception 'Поиск уже завершён или не найден'; end if;
  perform public.refresh_city_recommendations();
  return true;
end;
$$;
revoke all on function public.close_search(uuid,public.search_status) from public;
grant execute on function public.close_search(uuid,public.search_status) to authenticated;

-- Include searches already completed before this migration.
insert into public.incidents_archive(search_id,coarse_area,grid_cell,cell_point,duration_min,coverage_pct,completed_at)
select s.id,coalesce(nullif(btrim(s.public_area),''),'Район не указан'),
  round(extensions.st_x(p.cell_point)::numeric,2)::text||':'||round(extensions.st_y(p.cell_point)::numeric,2)::text,p.cell_point,
  greatest(0,round(extract(epoch from(coalesce(s.closed_at,now())-s.started_at))/60)::integer),
  coalesce(round((100*extensions.st_area(extensions.st_intersection(extensions.st_transform(s.search_area,6933),extensions.st_transform(c.area,6933)))/nullif(extensions.st_area(extensions.st_transform(s.search_area,6933)),0))::numeric,2),0),
  coalesce(s.closed_at,s.updated_at)
from public.searches s left join public.coverage c on c.search_id=s.id
cross join lateral(select extensions.st_snaptogrid(extensions.st_centroid(s.search_area),0.01)::extensions.geometry(Point,4326) cell_point)p
where s.status in ('found','closed') and s.search_area is not null
on conflict(search_id) do nothing;
select public.refresh_city_recommendations();
