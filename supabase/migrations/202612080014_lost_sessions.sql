create table public.lost_sessions (
  token text primary key,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  closed_at timestamptz,
  check(expires_at>created_at)
);
create index lost_sessions_expiry on public.lost_sessions(expires_at);
alter table public.lost_sessions enable row level security;
revoke all on public.lost_sessions from anon,authenticated;

create table public.lost_session_positions (
  id bigint generated always as identity primary key,
  token text not null references public.lost_sessions(token) on delete cascade,
  point extensions.geometry(Point,4326) not null,
  lat double precision not null check(lat between -90 and 90),
  lng double precision not null check(lng between -180 and 180),
  recorded_at timestamptz not null default now()
);
create index lost_session_positions_latest on public.lost_session_positions(token,recorded_at desc);
alter table public.lost_session_positions enable row level security;
revoke all on public.lost_session_positions from anon,authenticated;

create or replace function public.create_lost_session(p_lat double precision,p_lng double precision)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare token_value text:=encode(extensions.gen_random_bytes(32),'hex'); expiry timestamptz:=now()+interval '30 minutes';
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Координаты некорректны'; end if;
  delete from public.lost_sessions where expires_at<now() or closed_at is not null;
  insert into public.lost_sessions(token,expires_at) values(token_value,expiry);
  insert into public.lost_session_positions(token,point,lat,lng) values(token_value,extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326),p_lat,p_lng);
  return jsonb_build_object('token',token_value,'expires_at',expiry);
end;
$$;

create or replace function public.update_lost_session(p_token text,p_lat double precision,p_lng double precision)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare expiry timestamptz;
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Координаты некорректны'; end if;
  select s.expires_at into expiry from public.lost_sessions s where s.token=p_token and s.closed_at is null and s.expires_at>now() for update;
  if expiry is null then raise exception 'Ссылка истекла или закрыта'; end if;
  insert into public.lost_session_positions(token,point,lat,lng) values(p_token,extensions.st_setsrid(extensions.st_makepoint(p_lng,p_lat),4326),p_lat,p_lng);
  return expiry;
end;
$$;

create or replace function public.get_lost_session(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
  delete from public.lost_sessions where token=p_token and expires_at<=now();
  select jsonb_build_object('active',true,'expires_at',s.expires_at,'lat',p.lat,'lng',p.lng,'recorded_at',p.recorded_at)
  into result from public.lost_sessions s
  left join lateral(select pos.lat,pos.lng,pos.recorded_at from public.lost_session_positions pos where pos.token=s.token order by pos.recorded_at desc limit 1)p on true
  where s.token=p_token and s.closed_at is null and s.expires_at>now();
  return coalesce(result,jsonb_build_object('active',false));
end;
$$;

create or replace function public.close_lost_session(p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  delete from public.lost_sessions where token=p_token;
  return found;
end;
$$;

revoke all on function public.create_lost_session(double precision,double precision) from public;
revoke all on function public.update_lost_session(text,double precision,double precision) from public;
revoke all on function public.get_lost_session(text) from public;
revoke all on function public.close_lost_session(text) from public;
grant execute on function public.create_lost_session(double precision,double precision) to anon,authenticated;
grant execute on function public.update_lost_session(text,double precision,double precision) to anon,authenticated;
grant execute on function public.get_lost_session(text) to anon,authenticated;
grant execute on function public.close_lost_session(text) to anon,authenticated;
