-- Remove the fictional analytics table introduced for the earlier UI demo.
-- Real city reports will be built from the incident archive in a later migration.
drop table if exists public.city_demo_metrics;
