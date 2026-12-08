create type public.terrain_type as enum ('unknown','open','forest','dense');
alter table public.sectors add column terrain terrain_type not null default 'unknown';
grant update(terrain) on public.sectors to authenticated;

create table public.search_confidence_factors (
  search_id uuid primary key references public.searches(id) on delete cascade,
  daylight_factor numeric(4,3) not null check(daylight_factor between 0 and 1),
  twilight_factor numeric(4,3) not null check(twilight_factor between 0 and 1),
  night_factor numeric(4,3) not null check(night_factor between 0 and 1),
  open_terrain_factor numeric(4,3) not null check(open_terrain_factor between 0 and 1),
  forest_terrain_factor numeric(4,3) not null check(forest_terrain_factor between 0 and 1),
  dense_terrain_factor numeric(4,3) not null check(dense_terrain_factor between 0 and 1),
  bad_weather_factor numeric(4,3) not null check(bad_weather_factor between 0 and 1),
  updated_at timestamptz not null default now()
);
alter table public.search_confidence_factors enable row level security;
create policy "confidence_factors_read_team" on public.search_confidence_factors for select to authenticated using(public.is_search_member(search_id));
grant select on public.search_confidence_factors to authenticated;

create or replace function public.save_search_confidence_factors(
  p_search_id uuid,p_day numeric,p_twilight numeric,p_night numeric,
  p_open numeric,p_forest numeric,p_dense numeric,p_bad_weather numeric
)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_search_coordinator(p_search_id) then raise exception 'Настраивать формулу может координатор'; end if;
  if p_day not between 0 and 1 or p_twilight not between 0 and 1 or p_night not between 0 and 1
    or p_open not between 0 and 1 or p_forest not between 0 and 1 or p_dense not between 0 and 1
    or p_bad_weather not between 0 and 1 then raise exception 'Все коэффициенты должны быть от 0 до 1'; end if;
  insert into public.search_confidence_factors(search_id,daylight_factor,twilight_factor,night_factor,open_terrain_factor,forest_terrain_factor,dense_terrain_factor,bad_weather_factor)
  values(p_search_id,p_day,p_twilight,p_night,p_open,p_forest,p_dense,p_bad_weather)
  on conflict(search_id) do update set daylight_factor=excluded.daylight_factor,twilight_factor=excluded.twilight_factor,
    night_factor=excluded.night_factor,open_terrain_factor=excluded.open_terrain_factor,forest_terrain_factor=excluded.forest_terrain_factor,
    dense_terrain_factor=excluded.dense_terrain_factor,bad_weather_factor=excluded.bad_weather_factor,updated_at=now();
  return true;
end;
$$;
revoke all on function public.save_search_confidence_factors(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric) from public;
grant execute on function public.save_search_confidence_factors(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.search_confidence_factors;
exception when duplicate_object then null;
end;
$$;
