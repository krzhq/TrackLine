-- Keep authorized replay possible while removing the volunteer-to-route link
-- from completed searches and preserving only personal aggregate statistics.
alter table public.tracks add column replay_actor_id uuid;
alter table public.tracks alter column volunteer_id drop not null;
alter table public.track_points alter column volunteer_id drop not null;
alter table public.checkins alter column point drop not null;

create table public.completed_volunteer_stats (
  search_id uuid not null references public.searches(id) on delete cascade,
  volunteer_id uuid not null references public.profiles(id) on delete cascade,
  distance_km numeric(9,1) not null check(distance_km>=0),
  hours numeric(9,1) not null check(hours>=0),
  archived_at timestamptz not null default now(),
  primary key(search_id,volunteer_id)
);
alter table public.completed_volunteer_stats enable row level security;
revoke all on public.completed_volunteer_stats from anon,authenticated;

create or replace function public.anonymize_completed_search_tracks()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.status='active' and new.status in ('found','closed') then
    with ordered_points as (
      select tp.track_id,tp.lng,tp.lat,
        lag(tp.lng) over(partition by tp.track_id order by tp.recorded_at) previous_lng,
        lag(tp.lat) over(partition by tp.track_id order by tp.recorded_at) previous_lat
      from public.track_points tp where tp.search_id=new.id
    ), distance_by_track as (
      select o.track_id,sum(extensions.st_distance(
        extensions.st_setsrid(extensions.st_makepoint(o.lng,o.lat),4326)::extensions.geography,
        extensions.st_setsrid(extensions.st_makepoint(o.previous_lng,o.previous_lat),4326)::extensions.geography
      )) meters from ordered_points o where o.previous_lng is not null group by o.track_id
    ), time_by_track as (
      select tp.track_id,max(tp.recorded_at) last_point from public.track_points tp where tp.search_id=new.id group by tp.track_id
    )
    insert into public.completed_volunteer_stats(search_id,volunteer_id,distance_km,hours)
    select t.search_id,t.volunteer_id,
      round(coalesce(sum(d.meters),0)::numeric/1000,1),
      round(coalesce(sum(greatest(0,extract(epoch from least(coalesce(t.ended_at,p.last_point,t.started_at),now())-t.started_at))),0)::numeric/3600,1)
    from public.tracks t
    left join distance_by_track d on d.track_id=t.id
    left join time_by_track p on p.track_id=t.id
    where t.search_id=new.id and t.volunteer_id is not null
      and exists(select 1 from public.track_points existing_point where existing_point.track_id=t.id)
    group by t.search_id,t.volunteer_id
    on conflict(search_id,volunteer_id) do update set distance_km=excluded.distance_km,hours=excluded.hours,archived_at=now();

    update public.tracks t set replay_actor_id=m.actor_id,volunteer_id=null
    from (
      select t.volunteer_id,extensions.gen_random_uuid() actor_id
      from public.tracks t where t.search_id=new.id and t.volunteer_id is not null group by t.volunteer_id
    ) m where t.search_id=new.id and t.volunteer_id=m.volunteer_id;
    update public.track_points set volunteer_id=null where search_id=new.id;
    update public.search_participants set last_lat=null,last_lng=null,last_position_at=null where search_id=new.id;
    update public.checkins set point=null where search_id=new.id;
    update public.search_pairs set separated_since=null where search_id=new.id;
    update public.pair_alerts set resolved_at=now() where search_id=new.id and resolved_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.anonymize_completed_search_tracks() from public,anon,authenticated;
create trigger anonymize_search_tracks_after_completion
after update of status on public.searches
for each row execute function public.anonymize_completed_search_tracks();

create or replace function public.close_search(p_search_id uuid,p_status public.search_status)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('found','closed') then raise exception 'Выбери итог: найден или поиск завершён'; end if;
  if not public.is_search_coordinator(p_search_id) then raise exception 'Закрыть поиск может координатор'; end if;
  if exists(select 1 from public.tracks where search_id=p_search_id and ended_at is null) then
    raise exception 'Перед закрытием попроси участников остановить GPS-обходы';
  end if;
  update public.searches set status=p_status,closed_at=now(),updated_at=now() where id=p_search_id and status='active';
  if not found then raise exception 'Поиск уже завершён или не найден'; end if;
  perform public.refresh_city_recommendations();
  return true;
end;
$$;
revoke all on function public.close_search(uuid,public.search_status) from public;
grant execute on function public.close_search(uuid,public.search_status) to authenticated;

drop policy if exists "tracks_read_team" on public.tracks;
create policy "tracks_read_team" on public.tracks for select to authenticated
using (public.is_search_member(search_id) and public.is_search_open(search_id));
drop policy if exists "track_points_read_team" on public.track_points;
create policy "track_points_read_team" on public.track_points for select to authenticated
using (public.is_search_member(search_id) and public.is_search_open(search_id));

create or replace function public.get_search_replay_data(p_search_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к истории этого поиска'; end if;
  select jsonb_build_object(
    'points',coalesce((
      select jsonb_agg(jsonb_build_object('track_id',points.track_id,'volunteer_id',points.replay_actor,
        'name',points.display_name,'lat',points.lat,'lng',points.lng,'recorded_at',points.recorded_at) order by points.recorded_at)
      from (
        select tp.track_id,coalesce(t.replay_actor_id::text,t.volunteer_id::text) replay_actor,
          case when s.status='active' then coalesce(pr.display_name,'Участник')
            else 'Участник '||dense_rank() over(order by t.replay_actor_id)::text end display_name,
          tp.lat,tp.lng,tp.recorded_at
        from public.track_points tp join public.tracks t on t.id=tp.track_id
        join public.searches s on s.id=t.search_id left join public.profiles pr on pr.id=t.volunteer_id
        where tp.search_id=p_search_id order by tp.recorded_at desc limit 30000
      ) points
    ),'[]'::jsonb),
    'findings',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'kind',f.kind,'note',f.note,
      'is_important',f.is_important,'created_at',f.created_at,'lng',extensions.st_x(f.point),'lat',extensions.st_y(f.point)) order by f.created_at)
      from public.findings f where f.search_id=p_search_id),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_search_replay_data(uuid) from public;
grant execute on function public.get_search_replay_data(uuid) to authenticated;

create or replace function public.get_my_volunteer_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid:=(select auth.uid()); result jsonb;
begin
  if actor is null then raise exception 'Войди в аккаунт, чтобы открыть статистику'; end if;
  with active_tracks as (
    select t.id,t.search_id,t.started_at,coalesce(t.ended_at,latest.last_recorded_at,t.started_at) ended_at
    from public.tracks t join public.searches s on s.id=t.search_id
    left join lateral(select max(tp.recorded_at) last_recorded_at from public.track_points tp where tp.track_id=t.id) latest on true
    where t.volunteer_id=actor and s.status='active' and exists(select 1 from public.track_points tp where tp.track_id=t.id)
  ), active_distances as (
    select tp.track_id,sum(extensions.st_distance(
      extensions.st_setsrid(extensions.st_makepoint(tp.lng,tp.lat),4326)::extensions.geography,
      extensions.st_setsrid(extensions.st_makepoint(previous.lng,previous.lat),4326)::extensions.geography
    )) meters from public.track_points tp
    join lateral(select old.lng,old.lat from public.track_points old where old.track_id=tp.track_id and old.recorded_at<tp.recorded_at order by old.recorded_at desc limit 1) previous on true
    where tp.volunteer_id=actor group by tp.track_id
  ), active_totals as (
    select coalesce(sum(d.meters),0)::numeric distance_m,count(distinct t.search_id)::integer search_count,
      coalesce(sum(greatest(0,extract(epoch from least(t.ended_at,now())-t.started_at))),0)::numeric hours_seconds
    from active_tracks t left join active_distances d on d.track_id=t.id
  ), completed_totals as (
    select coalesce(sum(distance_km),0)::numeric distance_km,count(distinct search_id)::integer search_count,coalesce(sum(hours),0)::numeric hours
    from public.completed_volunteer_stats where volunteer_id=actor
  )
  select jsonb_build_object(
    'distance_km',round(c.distance_km+a.distance_m/1000,1),
    'search_count',c.search_count+a.search_count,
    'hours',round(c.hours+a.hours_seconds/3600,1)
  ) into result from completed_totals c cross join active_totals a;
  return result;
end;
$$;
revoke all on function public.get_my_volunteer_stats() from public;
grant execute on function public.get_my_volunteer_stats() to authenticated;
