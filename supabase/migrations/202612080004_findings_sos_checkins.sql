-- Private evidence uploads: every object is stored under <search UUID>/<random filename>.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('search-media','search-media',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=false,file_size_limit=5242880,allowed_mime_types=excluded.allowed_mime_types;

create policy "active team read search media" on storage.objects for select to authenticated
using (bucket_id='search-media' and case
  when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then public.is_search_member(split_part(name,'/',1)::uuid)
  else false end);
create policy "active team upload search media" on storage.objects for insert to authenticated
with check (bucket_id='search-media' and case
  when split_part(name,'/',1) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    then public.is_search_member(split_part(name,'/',1)::uuid)
  else false end);

create or replace function public.create_finding(
  p_search_id uuid,
  p_kind public.finding_type,
  p_geojson jsonb,
  p_note text default '',
  p_photo_path text default null
)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  created_id uuid;
  point_geom extensions.geometry(Point,4326);
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этому поиску'; end if;
  if char_length(coalesce(p_note,''))>2000 then raise exception 'Комментарий к находке слишком длинный'; end if;
  if p_photo_path is not null and split_part(p_photo_path,'/',1)<>p_search_id::text then raise exception 'Фото должно храниться в папке этого поиска'; end if;
  point_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text),4326)::extensions.geometry(Point,4326);
  if extensions.st_x(point_geom) not between -180 and 180 or extensions.st_y(point_geom) not between -90 and 90 then raise exception 'Координаты находки вне допустимого диапазона'; end if;
  insert into public.findings(search_id,author_id,kind,point,note,photo_path)
  values(p_search_id,(select auth.uid()),p_kind,point_geom,left(coalesce(p_note,''),2000),p_photo_path)
  returning id into created_id;
  return created_id;
end;
$$;

create or replace function public.create_sos_event(
  p_search_id uuid,
  p_geojson jsonb,
  p_message text default ''
)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  created_id uuid;
  point_geom extensions.geometry(Point,4326);
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этому поиску'; end if;
  point_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text),4326)::extensions.geometry(Point,4326);
  if extensions.st_x(point_geom) not between -180 and 180 or extensions.st_y(point_geom) not between -90 and 90 then raise exception 'Координаты SOS вне допустимого диапазона'; end if;
  insert into public.sos_events(search_id,volunteer_id,point,message)
  values(p_search_id,(select auth.uid()),point_geom,left(coalesce(p_message,''),500))
  returning id into created_id;
  return created_id;
end;
$$;

create or replace function public.respond_checkin(p_checkin_id uuid, p_geojson jsonb default null)
returns boolean language plpgsql security invoker set search_path = '' as $$
declare
  point_geom extensions.geometry(Point,4326);
  changed integer;
begin
  if p_geojson is not null then
    point_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_geojson::text),4326)::extensions.geometry(Point,4326);
    if extensions.st_x(point_geom) not between -180 and 180 or extensions.st_y(point_geom) not between -90 and 90 then raise exception 'Координаты check-in некорректны'; end if;
  end if;
  update public.checkins c set responded_at=now(),point=point_geom
  where c.id=p_checkin_id and c.volunteer_id=(select auth.uid()) and c.responded_at is null
    and public.is_search_member(c.search_id);
  get diagnostics changed = row_count;
  return changed=1;
end;
$$;

revoke all on function public.create_finding(uuid,public.finding_type,jsonb,text,text) from public;
revoke all on function public.create_sos_event(uuid,jsonb,text) from public;
revoke all on function public.respond_checkin(uuid,jsonb) from public;
grant execute on function public.create_finding(uuid,public.finding_type,jsonb,text,text) to authenticated;
grant execute on function public.create_sos_event(uuid,jsonb,text) to authenticated;
grant execute on function public.respond_checkin(uuid,jsonb) to authenticated;

create or replace function public.get_search_live_state(p_search_id uuid)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_member(p_search_id) then raise exception 'Нет доступа к этой карте'; end if;
  select jsonb_build_object(
    'search',(select jsonb_build_object('subject_name',s.subject_name,'subject_age',s.subject_age,'public_area',s.public_area,'coverage_radius_m',s.coverage_radius_m,'checkin_interval_min',s.checkin_interval_min,'status',s.status,'coverage_pct',coalesce(round((100*extensions.st_area(extensions.st_intersection(extensions.st_transform(s.search_area,6933),extensions.st_transform(c.area,6933)))/nullif(extensions.st_area(extensions.st_transform(s.search_area,6933)),0))::numeric,2),0)) from public.searches s left join public.coverage c on c.search_id=s.id where s.id=p_search_id),
    'coverage',(select case when c.area is null then null else extensions.st_asgeojson(c.area)::jsonb end from public.coverage c where c.search_id=p_search_id),
    'last_seen',(select jsonb_build_array(extensions.st_x(s.last_seen_point),extensions.st_y(s.last_seen_point)) from public.searches s where s.id=p_search_id),
    'sectors',coalesce((select jsonb_agg(jsonb_build_object('type','Feature','geometry',extensions.st_asgeojson(sec.area)::jsonb,'properties',jsonb_build_object('id',sec.id,'code',sec.code,'status',sec.status,'coverage_pct',sec.coverage_pct,'assigned_to',sec.assigned_to))) from public.sectors sec where sec.search_id=p_search_id),'[]'::jsonb),
    'tracks',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'volunteer_id',t.volunteer_id,'name',pr.display_name,'geometry',extensions.st_asgeojson(t.path)::jsonb)) from public.tracks t join public.profiles pr on pr.id=t.volunteer_id where t.search_id=p_search_id and t.path is not null),'[]'::jsonb),
    'volunteers',coalesce((select jsonb_agg(jsonb_build_object('id',p.user_id,'name',pr.display_name,'lat',p.last_lat,'lng',p.last_lng,'last_position_at',p.last_position_at)) from public.search_participants p join public.profiles pr on pr.id=p.user_id where p.search_id=p_search_id and p.status='active'),'[]'::jsonb),
    'findings',coalesce((select jsonb_agg(jsonb_build_object('type','Feature','geometry',extensions.st_asgeojson(f.point)::jsonb,'properties',jsonb_build_object('id',f.id,'kind',f.kind,'note',f.note,'photo_path',f.photo_path,'is_important',f.is_important,'author_id',f.author_id,'created_at',f.created_at))) from public.findings f where f.search_id=p_search_id),'[]'::jsonb),
    'sos',coalesce((select jsonb_agg(jsonb_build_object('type','Feature','geometry',extensions.st_asgeojson(e.point)::jsonb,'properties',jsonb_build_object('id',e.id,'volunteer_id',e.volunteer_id,'message',e.message,'created_at',e.created_at,'resolved_at',e.resolved_at))) from public.sos_events e where e.search_id=p_search_id and e.resolved_at is null),'[]'::jsonb)
  ) into result;
  return result;
end;
$$;
revoke all on function public.get_search_live_state(uuid) from public;
grant execute on function public.get_search_live_state(uuid) to authenticated;
