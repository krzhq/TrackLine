create type public.verification_status as enum ('pending','verified','rejected');

alter table public.profiles
  add column phone text check (phone is null or char_length(phone) <= 40),
  add column organization text check (organization is null or char_length(organization) <= 120),
  add column verification_status public.verification_status not null default 'pending',
  add column verification_reviewed_by uuid references public.profiles(id),
  add column verification_reviewed_at timestamptz;

-- Phone numbers are private to the profile owner; teammates only receive the
-- display name, organization and verification state.
revoke select on public.profiles from authenticated;
grant select (id,display_name,organization,verification_status,created_at) on public.profiles to authenticated;

create or replace function public.get_own_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',p.id,'display_name',p.display_name,'phone',p.phone,
    'organization',p.organization,'verification_status',p.verification_status)
  from public.profiles p where p.id=(select auth.uid());
$$;

create or replace function public.update_own_profile(p_display_name text,p_phone text,p_organization text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if (select auth.uid()) is null then raise exception 'Нужно войти в аккаунт'; end if;
  if char_length(trim(coalesce(p_display_name,''))) not between 2 and 100 then raise exception 'Имя должно быть от 2 до 100 символов'; end if;
  if char_length(coalesce(p_phone,''))>40 or char_length(coalesce(p_organization,''))>120 then raise exception 'Проверь телефон и название организации'; end if;
  update public.profiles set display_name=trim(p_display_name),phone=nullif(trim(p_phone),''),organization=nullif(trim(p_organization),'')
  where id=(select auth.uid());
  return found;
end;
$$;

create or replace function public.review_volunteer_verification(p_search_id uuid,p_user_id uuid,p_status public.verification_status)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Только координатор этого поиска может проверить участника'; end if;
  if not exists(select 1 from public.search_participants where search_id=p_search_id and user_id=p_user_id and role='volunteer' and status='active') then raise exception 'Участник не состоит в активной команде этого поиска'; end if;
  update public.profiles set verification_status=p_status,verification_reviewed_by=(select auth.uid()),verification_reviewed_at=now()
  where id=p_user_id;
  return found;
end;
$$;

revoke all on function public.get_own_profile() from public;
revoke all on function public.update_own_profile(text,text,text) from public;
revoke all on function public.review_volunteer_verification(uuid,uuid,public.verification_status) from public;
grant execute on function public.get_own_profile() to authenticated;
grant execute on function public.update_own_profile(text,text,text) to authenticated;
grant execute on function public.review_volunteer_verification(uuid,uuid,public.verification_status) to authenticated;

create table public.briefing_confirmations (
  search_id uuid not null references public.searches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  checklist jsonb not null,
  primary key(search_id,user_id),
  check (jsonb_typeof(checklist)='object')
);
alter table public.briefing_confirmations enable row level security;
create policy "briefing_read_self_or_coordinator" on public.briefing_confirmations for select to authenticated
using (user_id=(select auth.uid()) or public.is_search_coordinator(search_id));
grant select on public.briefing_confirmations to authenticated;

create or replace function public.confirm_safety_briefing(p_search_id uuid,p_checklist jsonb)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare confirmed timestamptz;
  checklist_count integer;
begin
  if not exists(select 1 from public.search_participants p where p.search_id=p_search_id and p.user_id=(select auth.uid()) and p.role='volunteer' and p.status='active') then
    raise exception 'Подтвердить брифинг могут только допущенные волонтёры';
  end if;
  if not exists(select 1 from public.searches s where s.id=p_search_id and s.status='active') then raise exception 'Поиск уже закрыт'; end if;
  if jsonb_typeof(p_checklist)<>'object' then raise exception 'Проверь все пункты брифинга'; end if;
  select count(*) into checklist_count from jsonb_object_keys(p_checklist);
  if checklist_count<>7
    or p_checklist->>'water' is distinct from 'true'
    or p_checklist->>'phone' is distinct from 'true'
    or p_checklist->>'light' is distinct from 'true'
    or p_checklist->>'clothing' is distinct from 'true'
    or p_checklist->>'partner' is distinct from 'true'
    or p_checklist->>'weather_sunset' is distinct from 'true'
    or p_checklist->>'sos' is distinct from 'true' then
    raise exception 'Подтверди все пункты брифинга';
  end if;
  insert into public.briefing_confirmations(search_id,user_id,checklist)
  values(p_search_id,(select auth.uid()),p_checklist)
  on conflict(search_id,user_id) do update set confirmed_at=now(),checklist=excluded.checklist
  returning confirmed_at into confirmed;
  return confirmed;
end;
$$;

create or replace function public.start_track(p_search_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := (select auth.uid()); created_track uuid;
begin
  if actor is null then raise exception 'Нужно войти в аккаунт'; end if;
  if not exists(select 1 from public.search_participants p where p.search_id=p_search_id and p.user_id=actor and p.role='volunteer' and p.status='active') then
    raise exception 'Нет доступа к этому поиску';
  end if;
  if not exists(select 1 from public.searches s where s.id=p_search_id and s.status='active') then raise exception 'Поиск уже закрыт'; end if;
  if not exists(select 1 from public.briefing_confirmations b where b.search_id=p_search_id and b.user_id=actor) then
    raise exception 'Сначала пройди брифинг безопасности';
  end if;
  select t.id into created_track from public.tracks t where t.search_id=p_search_id and t.volunteer_id=actor and t.ended_at is null limit 1;
  if created_track is not null then return created_track; end if;
  insert into public.tracks(search_id,volunteer_id) values(p_search_id,actor) returning id into created_track;
  return created_track;
end;
$$;

drop policy if exists "volunteer_create_own_track" on public.tracks;
revoke insert on public.tracks from authenticated;
revoke all on function public.confirm_safety_briefing(uuid,jsonb) from public;
revoke all on function public.start_track(uuid) from public;
grant execute on function public.confirm_safety_briefing(uuid,jsonb) to authenticated;
grant execute on function public.start_track(uuid) to authenticated;
