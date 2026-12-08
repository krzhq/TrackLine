-- Coarse, aggregated city metrics only. No personal or route coordinates belong here.
create table public.city_demo_metrics (
  id bigint generated always as identity primary key,
  month date not null,
  coarse_area text not null check (char_length(coarse_area) between 1 and 80),
  search_count smallint not null check (search_count >= 0),
  avg_duration_min smallint not null check (avg_duration_min >= 0),
  avg_coverage_pct numeric(5,2) not null check (avg_coverage_pct between 0 and 100),
  is_demo boolean not null default true,
  unique (month, coarse_area)
);

alter table public.city_demo_metrics enable row level security;
create policy "read aggregate city metrics" on public.city_demo_metrics for select to anon, authenticated using (true);
grant select on public.city_demo_metrics to anon, authenticated;
