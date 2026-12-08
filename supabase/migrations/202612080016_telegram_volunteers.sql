create table public.telegram_subscribers (
  chat_id bigint primary key,
  location extensions.geometry(Point,4326),
  radius_km numeric(5,1) not null default 5 check(radius_km between 1 and 100),
  is_active boolean not null default false,
  updated_at timestamptz not null default now()
);
create index telegram_subscribers_location on public.telegram_subscribers using gist(location);
alter table public.telegram_subscribers enable row level security;
revoke all on public.telegram_subscribers from anon,authenticated;

create table public.telegram_search_broadcasts (
  search_id uuid primary key references public.searches(id) on delete cascade,
  requested_at timestamptz not null default now()
);
alter table public.telegram_search_broadcasts enable row level security;
revoke all on public.telegram_search_broadcasts from anon,authenticated;

create or replace function public.telegram_set_location(p_chat_id bigint,p_lat double precision,p_lng double precision)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_chat_id is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Некорректные данные подписки'; end if;
  insert into public.telegram_subscribers(chat_id,location,is_active,updated_at)
  values(p_chat_id,extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326),true,now())
  on conflict(chat_id) do update set location=excluded.location,is_active=true,updated_at=now();
end;
$$;

create or replace function public.telegram_set_radius(p_chat_id bigint,p_radius numeric)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_chat_id is null or p_radius not between 1 and 100 then raise exception 'Радиус должен быть от 1 до 100 км'; end if;
  insert into public.telegram_subscribers(chat_id,radius_km,is_active) values(p_chat_id,p_radius,false)
  on conflict(chat_id) do update set radius_km=excluded.radius_km,updated_at=now();
end;
$$;

create or replace function public.telegram_stop(p_chat_id bigint)
returns void language sql security definer set search_path = '' as $$
  delete from public.telegram_subscribers where chat_id=p_chat_id;
$$;

create or replace function public.telegram_recipients_for_search(p_lat double precision,p_lng double precision)
returns table(chat_id bigint,radius_km numeric) language sql stable security definer set search_path = '' as $$
  select subscriber.chat_id,subscriber.radius_km from public.telegram_subscribers subscriber
  where subscriber.is_active and subscriber.location is not null
    and extensions.st_dwithin(subscriber.location::extensions.geography,
      extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326)::extensions.geography,
      subscriber.radius_km*1000);
$$;

create or replace function public.claim_search_telegram_broadcast(p_search_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Рассылку может запустить координатор поиска'; end if;
  if not exists(select 1 from public.searches where id=p_search_id and status='active') then raise exception 'Активный поиск не найден'; end if;
  insert into public.telegram_search_broadcasts(search_id) values(p_search_id) on conflict do nothing;
  if not found then raise exception 'Уведомление по этому поиску уже отправляли'; end if;
  select jsonb_build_object('public_code',s.public_code,'public_area',s.public_area,
    'lat',extensions.st_y(s.last_seen_point),'lng',extensions.st_x(s.last_seen_point))
  into result from public.searches s where s.id=p_search_id and s.status='active';
  if result is null then raise exception 'Активный поиск не найден'; end if;
  return result;
end;
$$;

revoke all on function public.telegram_set_location(bigint,double precision,double precision) from public,anon,authenticated;
revoke all on function public.telegram_set_radius(bigint,numeric) from public,anon,authenticated;
revoke all on function public.telegram_stop(bigint) from public,anon,authenticated;
revoke all on function public.telegram_recipients_for_search(double precision,double precision) from public,anon,authenticated;
revoke all on function public.claim_search_telegram_broadcast(uuid) from public,anon;
grant execute on function public.telegram_set_location(bigint,double precision,double precision) to service_role;
grant execute on function public.telegram_set_radius(bigint,numeric) to service_role;
grant execute on function public.telegram_stop(bigint) to service_role;
grant execute on function public.telegram_recipients_for_search(double precision,double precision) to service_role;
grant execute on function public.claim_search_telegram_broadcast(uuid) to authenticated;
