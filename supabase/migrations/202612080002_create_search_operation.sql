-- Create a search and its generated sector grid in a single authenticated request.
-- Geometry comes as GeoJSON and is parsed/validated in PostGIS before storage.
alter table public.sectors
  alter column area type extensions.geometry(MultiPolygon, 4326)
  using extensions.st_multi(area);

create or replace function public.create_search_operation(
  p_subject_name text,
  p_subject_age smallint,
  p_description text,
  p_clothing text,
  p_features text[],
  p_last_seen_at timestamptz,
  p_last_seen_geojson jsonb,
  p_area_geojson jsonb,
  p_public_area text,
  p_sector_size_m smallint,
  p_sectors_geojson jsonb
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  actor_id uuid := (select auth.uid());
  created_search_id uuid;
  point_geom extensions.geometry(Point, 4326);
  area_geom extensions.geometry(MultiPolygon, 4326);
  sector_geom extensions.geometry(MultiPolygon, 4326);
  sector_doc jsonb;
  sector_number integer := 0;
begin
  if actor_id is null then raise exception 'Нужно войти в аккаунт координатора'; end if;
  if nullif(trim(p_subject_name), '') is null or char_length(p_subject_name) > 160 then
    raise exception 'Укажи имя (до 160 символов)';
  end if;
  if p_subject_age is not null and (p_subject_age < 0 or p_subject_age > 120) then
    raise exception 'Проверь возраст';
  end if;
  if p_last_seen_at is null then raise exception 'Укажи время последнего появления'; end if;
  if p_sector_size_m not between 25 and 500 then raise exception 'Размер сектора должен быть от 25 до 500 метров'; end if;
  if jsonb_typeof(p_sectors_geojson) <> 'array' or jsonb_array_length(p_sectors_geojson) = 0 or jsonb_array_length(p_sectors_geojson) > 1200 then
    raise exception 'Сетка секторов пустая или слишком большая';
  end if;

  point_geom := extensions.st_setsrid(extensions.st_geomfromgeojson(p_last_seen_geojson::text), 4326)::extensions.geometry(Point, 4326);
  area_geom := extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson(p_area_geojson::text), 4326))::extensions.geometry(MultiPolygon, 4326);
  if extensions.st_isempty(point_geom) or extensions.st_x(point_geom) not between -180 and 180 or extensions.st_y(point_geom) not between -90 and 90 then
    raise exception 'Координаты точки вне допустимого диапазона';
  end if;
  if not extensions.st_isvalid(area_geom) or extensions.st_isempty(area_geom) or extensions.st_area(area_geom::extensions.geography) <= 0 then
    raise exception 'Контур поиска некорректный или пустой';
  end if;
  if exists (select 1 from unnest(coalesce(p_features, '{}'::text[])) f where f not in ('child', 'dementia', 'unfamiliar', 'medical')) then
    raise exception 'Неизвестное значение особенности поиска';
  end if;

  insert into public.searches (
    created_by, subject_name, subject_age, description, clothing, important_features,
    last_seen_at, last_seen_point, search_area, public_area, sector_size_m
  ) values (
    actor_id, trim(p_subject_name), p_subject_age, left(coalesce(p_description, ''), 1500),
    left(coalesce(p_clothing, ''), 500), coalesce(p_features, '{}'), p_last_seen_at,
    point_geom, area_geom, left(coalesce(p_public_area, ''), 100), p_sector_size_m
  ) returning id into created_search_id;

  for sector_doc in select value from jsonb_array_elements(p_sectors_geojson)
  loop
    sector_number := sector_number + 1;
    sector_geom := extensions.st_multi(extensions.st_setsrid(extensions.st_geomfromgeojson((sector_doc -> 'geometry')::text), 4326))::extensions.geometry(MultiPolygon, 4326);
    if not extensions.st_isvalid(sector_geom) or extensions.st_isempty(sector_geom)
      or not extensions.st_coveredby(sector_geom, area_geom) then
      raise exception 'Сектор % выходит за границы области поиска', sector_number;
    end if;
    insert into public.sectors (search_id, code, area)
    values (created_search_id, coalesce(nullif(sector_doc #>> '{properties,code}', ''), 'S-' || lpad(sector_number::text, 3, '0')), sector_geom);
  end loop;

  return created_search_id;
end;
$$;

revoke all on function public.create_search_operation(text, smallint, text, text, text[], timestamptz, jsonb, jsonb, text, smallint, jsonb) from public;
grant execute on function public.create_search_operation(text, smallint, text, text, text[], timestamptz, jsonb, jsonb, text, smallint, jsonb) to authenticated;
