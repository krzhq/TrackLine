create table public.search_pairs (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  volunteer_a uuid not null references public.profiles(id) on delete cascade,
  volunteer_b uuid not null references public.profiles(id) on delete cascade,
  separated_since timestamptz,
  last_alert_at timestamptz,
  created_at timestamptz not null default now(),
  check(volunteer_a<>volunteer_b),
  unique(search_id,volunteer_a),
  unique(search_id,volunteer_b)
);
create index search_pairs_search on public.search_pairs(search_id);
alter table public.search_pairs enable row level security;
create policy "search_pairs_read_team" on public.search_pairs for select to authenticated using(public.is_search_member(search_id));
grant select on public.search_pairs to authenticated;

create table public.pair_alerts (
  id bigint generated always as identity primary key,
  search_id uuid not null references public.searches(id) on delete cascade,
  pair_id uuid not null references public.search_pairs(id) on delete cascade,
  kind text not null check(kind in ('separated','position_lost')),
  message text not null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create index pair_alerts_active on public.pair_alerts(search_id,created_at desc) where resolved_at is null;
alter table public.pair_alerts enable row level security;
create policy "pair_alerts_read_team" on public.pair_alerts for select to authenticated using(public.is_search_member(search_id));
grant select on public.pair_alerts to authenticated;

create or replace function public.set_search_pair(p_search_id uuid,p_volunteer_a uuid,p_volunteer_b uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare pair_id uuid; first_user uuid; second_user uuid;
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Создавать пары может координатор'; end if;
  if p_volunteer_a=p_volunteer_b then raise exception 'В паре должны быть два разных участника'; end if;
  if not exists(select 1 from public.search_participants where search_id=p_search_id and user_id=p_volunteer_a and role='volunteer' and status='active')
    or not exists(select 1 from public.search_participants where search_id=p_search_id and user_id=p_volunteer_b and role='volunteer' and status='active') then
    raise exception 'Оба волонтёра должны состоять в активной команде';
  end if;
  first_user:=least(p_volunteer_a,p_volunteer_b);second_user:=greatest(p_volunteer_a,p_volunteer_b);
  if exists(select 1 from public.search_pairs where search_id=p_search_id and (volunteer_a in (first_user,second_user) or volunteer_b in (first_user,second_user))) then
    raise exception 'Один из участников уже состоит в паре';
  end if;
  insert into public.search_pairs(search_id,volunteer_a,volunteer_b) values(p_search_id,first_user,second_user) returning id into pair_id;
  return pair_id;
end;
$$;
revoke all on function public.set_search_pair(uuid,uuid,uuid) from public;
grant execute on function public.set_search_pair(uuid,uuid,uuid) to authenticated;

create or replace function public.remove_search_pair(p_pair_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare target_search uuid;
begin
  select search_id into target_search from public.search_pairs where id=p_pair_id;
  if target_search is null or not public.is_search_coordinator(target_search) then raise exception 'Нет доступа к паре'; end if;
  update public.pair_alerts set resolved_at=now() where pair_id=p_pair_id and resolved_at is null;
  delete from public.search_pairs where id=p_pair_id;
  return true;
end;
$$;
revoke all on function public.remove_search_pair(uuid) from public;
grant execute on function public.remove_search_pair(uuid) to authenticated;

create or replace function public.evaluate_search_pairs(p_search_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare pair_row record; alerts_created integer:=0; distance_value double precision; stale boolean; separated_value timestamptz;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этой команде'; end if;
  if not public.is_search_coordinator(p_search_id) then raise exception 'Проверку пар выполняет координатор'; end if;
  for pair_row in
    select sp.*,a.last_lat lat_a,a.last_lng lng_a,a.last_position_at at_a,b.last_lat lat_b,b.last_lng lng_b,b.last_position_at at_b
    from public.search_pairs sp
    join public.search_participants a on a.search_id=sp.search_id and a.user_id=sp.volunteer_a and a.status='active'
    join public.search_participants b on b.search_id=sp.search_id and b.user_id=sp.volunteer_b and b.status='active'
    where sp.search_id=p_search_id
  loop
    stale:=pair_row.at_a is null or pair_row.at_b is null or pair_row.at_a<now()-interval '60 seconds' or pair_row.at_b<now()-interval '60 seconds';
    if stale then
      if not exists(select 1 from public.pair_alerts where pair_id=pair_row.id and kind='position_lost' and resolved_at is null) then
        insert into public.pair_alerts(search_id,pair_id,kind,message)
        values(p_search_id,pair_row.id,'position_lost','Нет свежей GPS-позиции одного из напарников. Проверь связь и свяжись с координатором.');
        alerts_created:=alerts_created+1;
      end if;
      update public.pair_alerts set resolved_at=now() where pair_id=pair_row.id and kind='separated' and resolved_at is null;
      update public.search_pairs set separated_since=null where id=pair_row.id;
      continue;
    end if;
    update public.pair_alerts set resolved_at=now() where pair_id=pair_row.id and kind='position_lost' and resolved_at is null;
    distance_value:=extensions.st_distance(
      extensions.st_setsrid(extensions.st_makepoint(pair_row.lng_a,pair_row.lat_a),4326)::extensions.geography,
      extensions.st_setsrid(extensions.st_makepoint(pair_row.lng_b,pair_row.lat_b),4326)::extensions.geography
    );
    if distance_value>150 then
      update public.search_pairs set separated_since=coalesce(separated_since,now()) where id=pair_row.id returning separated_since into separated_value;
      if separated_value<now()-interval '60 seconds'
        and not exists(select 1 from public.pair_alerts where pair_id=pair_row.id and kind='separated' and resolved_at is null) then
        insert into public.pair_alerts(search_id,pair_id,kind,message)
        values(p_search_id,pair_row.id,'separated','Напарники находятся дальше 150 м друг от друга более минуты. Остановись в безопасном месте и восстанови связь.');
        alerts_created:=alerts_created+1;
      end if;
    else
      update public.search_pairs set separated_since=null where id=pair_row.id;
      update public.pair_alerts set resolved_at=now() where pair_id=pair_row.id and kind='separated' and resolved_at is null;
    end if;
  end loop;
  return alerts_created;
end;
$$;
revoke all on function public.evaluate_search_pairs(uuid) from public;
grant execute on function public.evaluate_search_pairs(uuid) to authenticated;

create or replace function public.get_search_pair_state(p_search_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этой команде'; end if;
  select jsonb_build_object(
    'pairs',coalesce((select jsonb_agg(jsonb_build_object(
      'id',sp.id,'volunteer_a',sp.volunteer_a,'name_a',pa.display_name,'lat_a',a.last_lat,'lng_a',a.last_lng,'at_a',a.last_position_at,
      'volunteer_b',sp.volunteer_b,'name_b',pb.display_name,'lat_b',b.last_lat,'lng_b',b.last_lng,'at_b',b.last_position_at
    )) from public.search_pairs sp join public.search_participants a on a.search_id=sp.search_id and a.user_id=sp.volunteer_a join public.profiles pa on pa.id=sp.volunteer_a join public.search_participants b on b.search_id=sp.search_id and b.user_id=sp.volunteer_b join public.profiles pb on pb.id=sp.volunteer_b where sp.search_id=p_search_id),'[]'::jsonb),
    'alerts',coalesce((select jsonb_agg(jsonb_build_object('id',al.id,'pair_id',al.pair_id,'kind',al.kind,'message',al.message,'created_at',al.created_at,'name_a',pa.display_name,'name_b',pb.display_name) order by al.created_at desc) from public.pair_alerts al join public.search_pairs sp on sp.id=al.pair_id join public.profiles pa on pa.id=sp.volunteer_a join public.profiles pb on pb.id=sp.volunteer_b where al.search_id=p_search_id and al.resolved_at is null),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_search_pair_state(uuid) from public;
grant execute on function public.get_search_pair_state(uuid) to authenticated;

do $$ begin
  alter publication supabase_realtime add table public.search_pairs;
  alter publication supabase_realtime add table public.pair_alerts;
exception when duplicate_object then null; end $$;
