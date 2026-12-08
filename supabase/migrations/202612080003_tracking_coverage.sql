-- Track points keep numeric coordinates for Realtime and a PostGIS point for spatial analysis.
alter table public.track_points add column lat double precision not null default 0;
alter table public.track_points add column lng double precision not null default 0;
alter table public.search_participants add column last_lat double precision;
alter table public.search_participants add column last_lng double precision;

-- Clients may create tracks, but all point writes and track-line updates go through validated RPCs.
revoke insert on public.track_points from authenticated;
revoke update on public.tracks from authenticated;
grant select, insert on public.tracks to authenticated;

drop policy if exists "volunteer_create_own_track" on public.tracks;
create policy "volunteer_create_own_track" on public.tracks for insert to authenticated
with check (volunteer_id=(select auth.uid()) and public.is_search_member(search_id) and exists (
  select 1 from public.search_participants p where p.search_id=public.tracks.search_id and p.user_id=(select auth.uid()) and p.role='volunteer' and p.status='active'
));

create or replace function public.append_track_points(p_track_id uuid, p_points jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  owner_id uuid := (select auth.uid());
  target_search uuid;
  track_started_at timestamptz;
  point_doc jsonb;
  lat_value double precision;
  lng_value double precision;
  accuracy_value real;
  speed_value real;
  point_time timestamptz;
  point_geom extensions.geometry(Point, 4326);
  previous_geom extensions.geometry(Point, 4326);
  previous_time timestamptz;
  accepted integer := 0;
  inserted integer;
  combined_coverage extensions.geometry(MultiPolygon, 4326);
begin
  if owner_id is null then raise exception 'Нужно войти в аккаунт'; end if;
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) < 1 or jsonb_array_length(p_points) > 100 then
    raise exception 'Пакет должен содержать от 1 до 100 точек';
  end if;
  select t.search_id,t.started_at into target_search,track_started_at from public.tracks t
  where t.id = p_track_id and t.volunteer_id = owner_id;
  if target_search is null or not public.is_search_member(target_search)
    or not exists(select 1 from public.search_participants p where p.search_id=target_search and p.user_id=owner_id and p.role='volunteer' and p.status='active')
    or not exists(select 1 from public.searches s where s.id=target_search and s.status='active') then
    raise exception 'Нет доступа к активному поиску';
  end if;
  select tp.point,tp.recorded_at into previous_geom,previous_time from public.track_points tp
  where tp.track_id=p_track_id order by tp.recorded_at desc limit 1;

  for point_doc in select value from jsonb_array_elements(p_points)
  loop
    lat_value := (point_doc ->> 'lat')::double precision;
    lng_value := (point_doc ->> 'lng')::double precision;
    accuracy_value := (point_doc ->> 'accuracy_m')::real;
    speed_value := nullif(point_doc ->> 'speed_mps','')::real;
    point_time := (point_doc ->> 'recorded_at')::timestamptz;
    if lat_value not between -90 and 90 or lng_value not between -180 and 180 or point_time is null
      or point_time > now() + interval '1 minute' or point_time < track_started_at - interval '10 seconds' then raise exception 'Точка GPS содержит некорректные координаты или время'; end if;
    if accuracy_value is null or accuracy_value not between 0 and 30 then continue; end if;
    if previous_time is not null and point_time <= previous_time then continue; end if;
    point_geom := extensions.st_setsrid(extensions.st_makepoint(lng_value,lat_value),4326)::extensions.geometry(Point,4326);
    if speed_value is null and previous_geom is not null and point_time > previous_time then
      speed_value := (extensions.st_distance(point_geom::extensions.geography,previous_geom::extensions.geography)
        / extract(epoch from point_time-previous_time))::real;
    end if;
    if speed_value is not null and speed_value not between 0 and 15 then continue; end if;
    insert into public.track_points(search_id,track_id,volunteer_id,point,lat,lng,accuracy_m,speed_mps,recorded_at)
    values(target_search,p_track_id,owner_id,point_geom,lat_value,lng_value,accuracy_value,speed_value,point_time)
    on conflict (track_id,recorded_at) do nothing;
    get diagnostics inserted = row_count;
    accepted := accepted + inserted;
    previous_geom := point_geom; previous_time := point_time;
  end loop;

  if accepted > 0 then
    update public.tracks t set path=(
      select case when count(*) >= 2 then extensions.st_makeline(tp.point order by tp.recorded_at)::extensions.geometry(LineString,4326) else null end
      from public.track_points tp where tp.track_id=p_track_id
    ) where t.id=p_track_id;
    update public.search_participants p set last_lat=latest.lat,last_lng=latest.lng,last_position_at=latest.recorded_at
    from (select tp.lat,tp.lng,tp.recorded_at from public.track_points tp where tp.track_id=p_track_id order by tp.recorded_at desc limit 1) latest
    where p.search_id=target_search and p.user_id=owner_id;

    select extensions.st_multi(extensions.st_collectionextract(extensions.st_intersection(
      extensions.st_unaryunion(extensions.st_collect(extensions.st_buffer(tp.point::extensions.geography,s.coverage_radius_m)::extensions.geometry)),
      s.search_area
    ),3))::extensions.geometry(MultiPolygon,4326)
    into combined_coverage
    from public.track_points tp
    join public.searches s on s.id=tp.search_id
    where tp.search_id=target_search
    group by s.search_area;
    update public.coverage set area=combined_coverage,updated_at=now() where search_id=target_search;
    update public.sectors sec set
      coverage_pct=coalesce(round((100 * extensions.st_area(extensions.st_intersection(
        extensions.st_transform(sec.area,6933),extensions.st_transform(combined_coverage,6933)
      )) / nullif(extensions.st_area(extensions.st_transform(sec.area,6933)),0))::numeric,2),0),
      status=case
        when sec.status='checked_poorly' then sec.status
        when coalesce(extensions.st_area(extensions.st_intersection(extensions.st_transform(sec.area,6933),extensions.st_transform(combined_coverage,6933)))/nullif(extensions.st_area(extensions.st_transform(sec.area,6933)),0),0)>=0.85 then 'checked'::public.sector_status
        when coalesce(extensions.st_area(extensions.st_intersection(extensions.st_transform(sec.area,6933),extensions.st_transform(combined_coverage,6933)))/nullif(extensions.st_area(extensions.st_transform(sec.area,6933)),0),0)>0 then 'in_progress'::public.sector_status
        else 'not_checked'::public.sector_status
      end,
      updated_at=now()
    where sec.search_id=target_search;
  end if;
  return accepted;
end;
$$;

create or replace function public.finish_track(p_track_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  update public.tracks t set ended_at=coalesce(t.ended_at,now())
  where t.id=p_track_id and t.volunteer_id=(select auth.uid())
    and public.is_search_member(t.search_id);
  get diagnostics changed = row_count;
  return changed=1;
end;
$$;

create or replace function public.get_search_live_state(p_search_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этой карте'; end if;
  select jsonb_build_object(
    'search',(select jsonb_build_object('subject_name',s.subject_name,'subject_age',s.subject_age,'public_area',s.public_area,'coverage_radius_m',s.coverage_radius_m,'status',s.status,'coverage_pct',coalesce(round((100*extensions.st_area(extensions.st_intersection(extensions.st_transform(s.search_area,6933),extensions.st_transform(c.area,6933)))/nullif(extensions.st_area(extensions.st_transform(s.search_area,6933)),0))::numeric,2),0)) from public.searches s left join public.coverage c on c.search_id=s.id where s.id=p_search_id),
    'coverage',(select case when c.area is null then null else extensions.st_asgeojson(c.area)::jsonb end from public.coverage c where c.search_id=p_search_id),
    'last_seen',(select jsonb_build_array(extensions.st_x(s.last_seen_point),extensions.st_y(s.last_seen_point)) from public.searches s where s.id=p_search_id),
    'sectors',coalesce((select jsonb_agg(jsonb_build_object('type','Feature','geometry',extensions.st_asgeojson(sec.area)::jsonb,'properties',jsonb_build_object('code',sec.code,'status',sec.status,'coverage_pct',sec.coverage_pct,'assigned_to',sec.assigned_to))) from public.sectors sec where sec.search_id=p_search_id),'[]'::jsonb),
    'tracks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'volunteer_id',t.volunteer_id,'name',pr.display_name,'geometry',extensions.st_asgeojson(t.path)::jsonb)) from public.tracks t join public.profiles pr on pr.id=t.volunteer_id where t.search_id=p_search_id and t.path is not null),'[]'::jsonb),
    'volunteers',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',pr.display_name,'lat',p.last_lat,'lng',p.last_lng,'last_position_at',p.last_position_at)) from public.search_participants p join public.profiles pr on pr.id=p.user_id where p.search_id=p_search_id and p.status='active'),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;

revoke all on function public.append_track_points(uuid,jsonb) from public;
revoke all on function public.finish_track(uuid) from public;
revoke all on function public.get_search_live_state(uuid) from public;
grant execute on function public.append_track_points(uuid,jsonb) to authenticated;
grant execute on function public.finish_track(uuid) to authenticated;
grant execute on function public.get_search_live_state(uuid) to authenticated;
