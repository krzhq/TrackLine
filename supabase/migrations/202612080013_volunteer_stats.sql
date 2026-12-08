create or replace function public.get_my_volunteer_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare actor uuid:=(select auth.uid()); result jsonb;
begin
  if actor is null then raise exception 'Войди в аккаунт, чтобы открыть статистику'; end if;
  with owned_tracks as (
    select t.id,t.search_id,t.started_at,coalesce(t.ended_at,latest.last_recorded_at,t.started_at) ended_at
    from public.tracks t
    left join lateral(select max(tp.recorded_at) last_recorded_at from public.track_points tp where tp.track_id=t.id) latest on true
    where t.volunteer_id=actor and exists(select 1 from public.track_points tp where tp.track_id=t.id)
  ), distances as (
    select tp.track_id,sum(extensions.st_distance(
      extensions.st_setsrid(extensions.st_makepoint(tp.lng,tp.lat),4326)::extensions.geography,
      extensions.st_setsrid(extensions.st_makepoint(previous.lng,previous.lat),4326)::extensions.geography
    )) meters
    from public.track_points tp
    join lateral(select old.lng,old.lat from public.track_points old where old.track_id=tp.track_id and old.recorded_at<tp.recorded_at order by old.recorded_at desc limit 1) previous on true
    where tp.volunteer_id=actor
    group by tp.track_id
  )
  select jsonb_build_object(
    'distance_km',round(coalesce(sum(d.meters),0)::numeric/1000,1),
    'search_count',count(distinct t.search_id),
    'hours',round(coalesce(sum(greatest(0,extract(epoch from least(t.ended_at,now())-t.started_at))),0)::numeric/3600,1)
  ) into result from owned_tracks t left join distances d on d.track_id=t.id;
  return result;
end;
$$;
revoke all on function public.get_my_volunteer_stats() from public;
grant execute on function public.get_my_volunteer_stats() to authenticated;
