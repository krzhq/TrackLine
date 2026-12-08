-- Trackline initial schema. Run with Supabase CLI: supabase db reset / supabase db push.
create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

create type public.search_status as enum ('active', 'found', 'closed');
create type public.participant_role as enum ('coordinator', 'volunteer');
create type public.participant_status as enum ('requested', 'active', 'rejected', 'left');
create type public.sector_status as enum ('not_checked', 'in_progress', 'checked', 'checked_poorly');
create type public.finding_type as enum ('item', 'trace', 'witness', 'hazard');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Волонтёр' check (char_length(display_name) between 1 and 100),
  created_at timestamptz not null default now()
);

create table public.searches (
  id uuid primary key default extensions.gen_random_uuid(),
  public_code text not null unique default encode(extensions.gen_random_bytes(6), 'hex'),
  created_by uuid not null references public.profiles(id),
  status public.search_status not null default 'active',
  -- Sensitive fields are visible only to active participants.
  subject_name text not null,
  subject_age smallint check (subject_age between 0 and 120),
  photo_path text,
  description text not null default '',
  clothing text not null default '',
  important_features text[] not null default '{}',
  last_seen_at timestamptz,
  last_seen_point extensions.geometry(Point, 4326),
  search_area extensions.geometry(MultiPolygon, 4326),
  public_area text not null default '',
  coverage_radius_m smallint not null default 15 check (coverage_radius_m between 5 and 100),
  sector_size_m smallint not null default 100 check (sector_size_m between 25 and 500),
  checkin_interval_min smallint not null default 30 check (checkin_interval_min between 5 and 240),
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.search_participants (
  search_id uuid not null references public.searches(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.participant_role not null default 'volunteer',
  status public.participant_status not null default 'requested',
  joined_at timestamptz,
  last_position_at timestamptz,
  primary key (search_id, user_id)
);

create table public.sectors (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  code text not null,
  area extensions.geometry(Polygon, 4326) not null,
  status public.sector_status not null default 'not_checked',
  assigned_to uuid references public.profiles(id) on delete set null,
  coverage_pct numeric(5,2) not null default 0 check (coverage_pct between 0 and 100),
  override_note text,
  updated_at timestamptz not null default now(),
  unique (search_id, code)
);

create table public.tracks (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  volunteer_id uuid not null references public.profiles(id) on delete cascade,
  sector_id uuid references public.sectors(id) on delete set null,
  path extensions.geometry(LineString, 4326),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (search_id, volunteer_id, started_at)
);

create table public.track_points (
  id bigint generated always as identity primary key,
  search_id uuid not null references public.searches(id) on delete cascade,
  track_id uuid not null references public.tracks(id) on delete cascade,
  volunteer_id uuid not null references public.profiles(id) on delete cascade,
  point extensions.geometry(Point, 4326) not null,
  accuracy_m real not null check (accuracy_m >= 0 and accuracy_m <= 30),
  speed_mps real check (speed_mps is null or (speed_mps >= 0 and speed_mps <= 15)),
  recorded_at timestamptz not null,
  received_at timestamptz not null default now(),
  unique (track_id, recorded_at)
);

create table public.coverage (
  search_id uuid primary key references public.searches(id) on delete cascade,
  area extensions.geometry(MultiPolygon, 4326),
  updated_at timestamptz not null default now()
);

create table public.findings (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  kind public.finding_type not null,
  point extensions.geometry(Point, 4326) not null,
  photo_path text,
  note text not null default '' check (char_length(note) <= 2000),
  is_important boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.comments (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  author_id uuid not null references public.profiles(id),
  finding_id uuid references public.findings(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);

create table public.sos_events (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  volunteer_id uuid not null references public.profiles(id),
  point extensions.geometry(Point, 4326) not null,
  message text not null default '' check (char_length(message) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create table public.checkins (
  id uuid primary key default extensions.gen_random_uuid(),
  search_id uuid not null references public.searches(id) on delete cascade,
  volunteer_id uuid not null references public.profiles(id),
  requested_at timestamptz not null default now(),
  responded_at timestamptz,
  point extensions.geometry(Point, 4326)
);

create index searches_last_seen_gist on public.searches using gist (last_seen_point);
create index searches_area_gist on public.searches using gist (search_area);
create index sectors_area_gist on public.sectors using gist (area);
create index sectors_search_status on public.sectors (search_id, status);
create index tracks_path_gist on public.tracks using gist (path);
create index tracks_search_volunteer on public.tracks (search_id, volunteer_id);
create index track_points_point_gist on public.track_points using gist (point);
create index track_points_search_time on public.track_points (search_id, recorded_at desc);
create index coverage_area_gist on public.coverage using gist (area);
create index findings_point_gist on public.findings using gist (point);
create index findings_search_time on public.findings (search_id, created_at desc);
create index comments_search_time on public.comments (search_id, created_at desc);
create index sos_events_point_gist on public.sos_events using gist (point);
create index checkins_search_pending on public.checkins (search_id, responded_at);

create or replace function public.is_search_member(target_search uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.search_participants p
    where p.search_id = target_search and p.user_id = (select auth.uid()) and p.status = 'active'
  );
$$;

create or replace function public.shares_active_search(target_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.search_participants mine
    join public.search_participants teammate on teammate.search_id = mine.search_id
    where mine.user_id = (select auth.uid()) and mine.status = 'active'
      and teammate.user_id = target_user and teammate.status = 'active');
$$;

create or replace function public.is_search_open(target_search uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.searches s where s.id = target_search and s.status = 'active');
$$;

create or replace function public.is_search_coordinator(target_search uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.search_participants p
    where p.search_id = target_search and p.user_id = (select auth.uid())
      and p.status = 'active' and p.role = 'coordinator'
  );
$$;

revoke all on function public.is_search_member(uuid) from public;
revoke all on function public.is_search_open(uuid) from public;
revoke all on function public.shares_active_search(uuid) from public;
revoke all on function public.is_search_coordinator(uuid) from public;
grant execute on function public.is_search_member(uuid) to authenticated;
grant execute on function public.is_search_open(uuid) to authenticated;
grant execute on function public.shares_active_search(uuid) to authenticated;
grant execute on function public.is_search_coordinator(uuid) to authenticated;

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'display_name'), ''), 'Волонтёр'))
  on conflict (id) do nothing;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.add_search_coordinator()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.search_participants(search_id, user_id, role, status, joined_at)
  values (new.id, new.created_by, 'coordinator', 'active', now());
  insert into public.coverage(search_id) values (new.id);
  return new;
end;
$$;
create trigger on_search_created after insert on public.searches
for each row execute procedure public.add_search_coordinator();

-- Public page projection deliberately excludes name, age, photo, description, clothing and exact coordinates.
create or replace view public.public_searches as
select s.public_code, s.status, s.public_area, s.started_at,
       (select count(*)::integer from public.search_participants p
        where p.search_id = s.id and p.status = 'active') as volunteer_count
from public.searches s
where s.status in ('active', 'found');
grant select on public.public_searches to anon, authenticated;

alter table public.profiles enable row level security;
alter table public.searches enable row level security;
alter table public.search_participants enable row level security;
alter table public.sectors enable row level security;
alter table public.tracks enable row level security;
alter table public.track_points enable row level security;
alter table public.coverage enable row level security;
alter table public.findings enable row level security;
alter table public.comments enable row level security;
alter table public.sos_events enable row level security;
alter table public.checkins enable row level security;

create policy "profiles_read_self_or_teammates" on public.profiles for select to authenticated
using (id = (select auth.uid()) or public.shares_active_search(id));
create policy "profiles_update_self" on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy "search_read_active_team" on public.searches for select to authenticated
using (public.is_search_member(id));
create policy "search_create_signed_in" on public.searches for insert to authenticated
with check (created_by = (select auth.uid()));
create policy "search_coordinator_update" on public.searches for update to authenticated
using (public.is_search_coordinator(id)) with check (public.is_search_coordinator(id));

create policy "participants_team_or_self_read" on public.search_participants for select to authenticated
using (user_id = (select auth.uid()) or public.is_search_coordinator(search_id)
  or (status = 'active' and public.is_search_member(search_id)));
create policy "volunteer_request_join" on public.search_participants for insert to authenticated
with check (user_id = (select auth.uid()) and role = 'volunteer' and status = 'requested'
  and public.is_search_open(search_id));
create policy "coordinator_manage_participants" on public.search_participants for update to authenticated
using (public.is_search_coordinator(search_id)) with check (public.is_search_coordinator(search_id));
create policy "volunteer_leave_search" on public.search_participants for update to authenticated
using (user_id = (select auth.uid()) and role = 'volunteer')
with check (user_id = (select auth.uid()) and role = 'volunteer' and status = 'left');

create policy "sectors_read_team" on public.sectors for select to authenticated
using (public.is_search_member(search_id));
create policy "coordinator_create_sectors" on public.sectors for insert to authenticated
with check (public.is_search_coordinator(search_id));
create policy "coordinator_update_sectors" on public.sectors for update to authenticated
using (public.is_search_coordinator(search_id)) with check (public.is_search_coordinator(search_id));
create or replace function public.claim_sector(target_sector uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare updated_count integer;
begin
  update public.sectors s set assigned_to = (select auth.uid()), status = 'in_progress', updated_at = now()
  where s.id = target_sector and s.assigned_to is null and s.status in ('not_checked', 'in_progress')
    and public.is_search_member(s.search_id)
    and exists (select 1 from public.search_participants p where p.search_id = s.search_id
      and p.user_id = (select auth.uid()) and p.role = 'volunteer' and p.status = 'active');
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end;
$$;
revoke all on function public.claim_sector(uuid) from public;
grant execute on function public.claim_sector(uuid) to authenticated;

create policy "tracks_read_team" on public.tracks for select to authenticated
using (public.is_search_member(search_id));
create policy "volunteer_create_own_track" on public.tracks for insert to authenticated
with check (volunteer_id = (select auth.uid()) and public.is_search_member(search_id));
create policy "volunteer_update_own_track" on public.tracks for update to authenticated
using (volunteer_id = (select auth.uid()) and public.is_search_member(search_id))
with check (volunteer_id = (select auth.uid()) and public.is_search_member(search_id));

create policy "track_points_read_team" on public.track_points for select to authenticated
using (public.is_search_member(search_id));
create policy "volunteer_add_own_points" on public.track_points for insert to authenticated
with check (volunteer_id = (select auth.uid()) and public.is_search_member(search_id)
  and exists (select 1 from public.tracks t where t.id = track_id and t.search_id = public.track_points.search_id and t.volunteer_id = (select auth.uid())));

create policy "coverage_read_team" on public.coverage for select to authenticated
using (public.is_search_member(search_id));
-- Coverage geometry is server-maintained; clients have no write policy.

create policy "findings_read_team" on public.findings for select to authenticated
using (public.is_search_member(search_id));
create policy "volunteer_create_finding" on public.findings for insert to authenticated
with check (author_id = (select auth.uid()) and public.is_search_member(search_id));
create policy "author_or_coordinator_update_finding" on public.findings for update to authenticated
using (author_id = (select auth.uid()) or public.is_search_coordinator(search_id))
with check (author_id = (select auth.uid()) or public.is_search_coordinator(search_id));

create policy "comments_read_team" on public.comments for select to authenticated
using (public.is_search_member(search_id));
create policy "member_create_comment" on public.comments for insert to authenticated
with check (author_id = (select auth.uid()) and public.is_search_member(search_id));

create policy "sos_read_team" on public.sos_events for select to authenticated
using (public.is_search_member(search_id));
create policy "volunteer_send_sos" on public.sos_events for insert to authenticated
with check (volunteer_id = (select auth.uid()) and public.is_search_member(search_id));
create policy "coordinator_resolve_sos" on public.sos_events for update to authenticated
using (public.is_search_coordinator(search_id)) with check (public.is_search_coordinator(search_id));

create policy "checkins_read_team" on public.checkins for select to authenticated
using (public.is_search_member(search_id));
create policy "coordinator_request_checkin" on public.checkins for insert to authenticated
with check (public.is_search_coordinator(search_id));
create policy "volunteer_respond_checkin" on public.checkins for update to authenticated
using (volunteer_id = (select auth.uid()) and public.is_search_member(search_id))
with check (volunteer_id = (select auth.uid()) and public.is_search_member(search_id));

grant usage on schema public, extensions to anon, authenticated;
grant select on public.profiles to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant select, insert, update on public.searches to authenticated;
grant select, insert, update on public.search_participants to authenticated;
grant select, insert on public.sectors to authenticated;
grant update (code, area, status, assigned_to, coverage_pct, override_note, updated_at) on public.sectors to authenticated;
grant select, insert, update on public.tracks to authenticated;
grant select, insert on public.track_points to authenticated;
grant select on public.coverage to authenticated;
grant select, insert, update on public.findings to authenticated;
grant select, insert on public.comments to authenticated;
grant select, insert, update on public.sos_events to authenticated;
grant select, insert, update on public.checkins to authenticated;


-- Realtime streams remain subject to each table's RLS policies.
do $$
begin
  alter publication supabase_realtime add table public.searches;
  alter publication supabase_realtime add table public.search_participants;
  alter publication supabase_realtime add table public.sectors;
  alter publication supabase_realtime add table public.tracks;
  alter publication supabase_realtime add table public.track_points;
  alter publication supabase_realtime add table public.coverage;
  alter publication supabase_realtime add table public.findings;
  alter publication supabase_realtime add table public.comments;
  alter publication supabase_realtime add table public.sos_events;
  alter publication supabase_realtime add table public.checkins;
exception when duplicate_object then null;
end;
$$;
