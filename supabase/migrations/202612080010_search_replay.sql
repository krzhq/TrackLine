-- Replay uses the original timestamped GPS observations; no generated route data.
create or replace function public.get_search_replay_data(p_search_id uuid)
returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then
    raise exception 'Нет доступа к истории этого поиска';
  end if;

  select jsonb_build_object(
    'points', coalesce((
      select jsonb_agg(jsonb_build_object(
        'track_id', points.track_id,
        'volunteer_id', points.volunteer_id,
        'name', points.display_name,
        'lat', points.lat,
        'lng', points.lng,
        'recorded_at', points.recorded_at
      ) order by points.recorded_at)
      from (
        select tp.track_id,tp.volunteer_id,pr.display_name,tp.lat,tp.lng,tp.recorded_at
        from public.track_points tp
        join public.profiles pr on pr.id=tp.volunteer_id
        where tp.search_id=p_search_id
        order by tp.recorded_at desc
        limit 30000
      ) points
    ), '[]'::jsonb),
    'findings', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',f.id,'kind',f.kind,'note',f.note,'is_important',f.is_important,
        'created_at',f.created_at,'lng',extensions.st_x(f.point),'lat',extensions.st_y(f.point)
      ) order by f.created_at)
      from public.findings f where f.search_id=p_search_id
    ), '[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.get_search_replay_data(uuid) from public;
grant execute on function public.get_search_replay_data(uuid) to authenticated;
