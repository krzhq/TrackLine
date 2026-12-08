create table public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.platform_admins enable row level security;
revoke all on public.platform_admins from anon,authenticated;

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.platform_admins where user_id=(select auth.uid()));
$$;
revoke all on function public.is_platform_admin() from public;
grant execute on function public.is_platform_admin() to authenticated;

create table public.qr_points (
  id uuid primary key default extensions.gen_random_uuid(),
  code text not null unique default encode(extensions.gen_random_bytes(8),'hex'),
  park_name text not null check(char_length(park_name) between 2 and 120),
  point extensions.geometry(Point,4326) not null,
  description text not null default '' check(char_length(description)<=500),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  is_active boolean not null default true
);
create index qr_points_point_gist on public.qr_points using gist(point);
alter table public.qr_points enable row level security;
revoke all on public.qr_points from anon,authenticated;

create or replace function public.admin_create_qr_point(p_name text,p_lat double precision,p_lng double precision,p_description text default '')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result public.qr_points;
begin
  if not public.is_platform_admin() then raise exception 'Создавать QR-метки может только администратор'; end if;
  if char_length(trim(coalesce(p_name,''))) not between 2 and 120 or char_length(coalesce(p_description,''))>500 then raise exception 'Проверь название и описание'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Координаты некорректны'; end if;
  insert into public.qr_points(park_name,point,description,created_by)
  values(trim(p_name),extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326),trim(coalesce(p_description,'')),(select auth.uid())) returning * into result;
  return jsonb_build_object('code',result.code,'park_name',result.park_name,'lat',p_lat,'lng',p_lng,'description',result.description);
end;
$$;

create or replace function public.admin_list_qr_points()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('code',q.code,'park_name',q.park_name,'lat',extensions.st_y(q.point),'lng',extensions.st_x(q.point),'description',q.description,'is_active',q.is_active) order by q.created_at desc),'[]'::jsonb)
  from public.qr_points q where public.is_platform_admin();
$$;

create or replace function public.admin_set_qr_point_active(p_code text,p_active boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_platform_admin() then raise exception 'Нет доступа'; end if;
  update public.qr_points set is_active=p_active where code=p_code;
  return found;
end;
$$;

create or replace function public.get_public_qr_point(p_code text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when q.id is null then null else jsonb_build_object('code',q.code,'park_name',q.park_name,'lat',extensions.st_y(q.point),'lng',extensions.st_x(q.point),'description',q.description) end
  from (select p_code code) requested left join public.qr_points q on q.code=requested.code and q.is_active;
$$;

revoke all on function public.admin_create_qr_point(text,double precision,double precision,text) from public;
revoke all on function public.admin_list_qr_points() from public;
revoke all on function public.admin_set_qr_point_active(text,boolean) from public;
revoke all on function public.get_public_qr_point(text) from public;
grant execute on function public.admin_create_qr_point(text,double precision,double precision,text) to authenticated;
grant execute on function public.admin_list_qr_points() to authenticated;
grant execute on function public.admin_set_qr_point_active(text,boolean) to authenticated;
grant execute on function public.get_public_qr_point(text) to anon,authenticated;
