'use client';

import { createMapStyle } from '@/lib/maps/style';

import { useEffect, useRef, useState } from 'react';
import { Map as MapLibre, NavigationControl, ScaleControl, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { Feature, FeatureCollection, MultiPolygon, Point, Polygon } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useI18n } from '@/lib/i18n';

export type LngLat = [number, number];
export type SectorFeature = Feature<Polygon | MultiPolygon, { code: string; coverage_pct: number }>;

const emptySectors: FeatureCollection<Polygon | MultiPolygon, { code: string; coverage_pct: number }> = { type: 'FeatureCollection', features: [] };

type Props = {
  mode: 'location' | 'boundary' | 'pan';
  location: LngLat | null;
  boundaryPoints: LngLat[];
  sectors: FeatureCollection<Polygon | MultiPolygon, { code: string; coverage_pct: number }>;
  onLocation: (point: LngLat) => void;
  onBoundaryPoint: (point: LngLat) => void;
};

export function SearchOperationMap({ mode, location, boundaryPoints, sectors, onLocation, onBoundaryPoint }: Props) {
  const { t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const modeRef = useRef(mode);
  const callbacks = useRef({ onLocation, onBoundaryPoint });
  const [mapError, setMapError] = useState('');
  modeRef.current = mode;
  callbacks.current = { onLocation, onBoundaryPoint };

  useEffect(() => {
    if (!container.current) return;
    const map = new MapLibre({
      container: container.current,
      center: [76.945, 43.238],
      zoom: 12,
      minZoom: 3,
      maxZoom: 19,
      attributionControl: { compact: false },
      style: createMapStyle(),
    });
    mapRef.current = map;
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new ScaleControl({ maxWidth: 100, unit: 'metric' }), 'bottom-left');
    map.on('error', () => setMapError('map.error'));
    map.on('load', () => {
      setMapError('');
      map.addSource('last-seen', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'last-seen-halo', type: 'circle', source: 'last-seen', paint: { 'circle-radius': 15, 'circle-color': '#df805d', 'circle-opacity': 0.2 } });
      map.addLayer({ id: 'last-seen-point', type: 'circle', source: 'last-seen', paint: { 'circle-radius': 7, 'circle-color': '#d47755', 'circle-stroke-color': '#fffdf7', 'circle-stroke-width': 3 } });
      map.addSource('search-boundary', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'boundary-fill', type: 'fill', source: 'search-boundary', paint: { 'fill-color': '#718d70', 'fill-opacity': 0.11 } });
      map.addLayer({ id: 'boundary-line', type: 'line', source: 'search-boundary', paint: { 'line-color': '#617b5f', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
      map.addSource('boundary-points', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({ id: 'boundary-point-dots', type: 'circle', source: 'boundary-points', paint: { 'circle-radius': 4, 'circle-color': '#617b5f', 'circle-stroke-color': '#fffdf7', 'circle-stroke-width': 2 } });
      map.addSource('sectors', { type: 'geojson', data: emptySectors });
      map.addLayer({ id: 'sector-fills', type: 'fill', source: 'sectors', paint: { 'fill-color': '#83a27d', 'fill-opacity': 0.23 } });
      map.addLayer({ id: 'sector-lines', type: 'line', source: 'sectors', paint: { 'line-color': '#5c795d', 'line-width': 1.2 } });
      map.addLayer({ id: 'sector-labels', type: 'symbol', source: 'sectors', layout: { 'text-field': ['get', 'code'], 'text-size': 10, 'text-font': ['Open Sans Regular'] }, paint: { 'text-color': '#314631', 'text-halo-color': '#f6f5ef', 'text-halo-width': 1.5 } });
      syncGeoJSON();
    });
    map.on('click', event => {
      const point: LngLat = [event.lngLat.lng, event.lngLat.lat];
      if (modeRef.current === 'location') callbacks.current.onLocation(point);
      if (modeRef.current === 'boundary') callbacks.current.onBoundaryPoint(point);
    });
    return () => { map.remove(); mapRef.current = null; };
    // The map is created once. Mutable refs keep handlers current.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { syncGeoJSON(); }, [location, boundaryPoints, sectors]);

  function syncGeoJSON() {
    const map = mapRef.current;
    if (!map?.isStyleLoaded()) return;
    const pointSource = map.getSource('last-seen') as GeoJSONSource | undefined;
    pointSource?.setData({ type: 'FeatureCollection', features: location ? [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: location } }] : [] });
    const boundarySource = map.getSource('search-boundary') as GeoJSONSource | undefined;
    if (boundarySource) {
      const points = boundaryPoints.length >= 3 ? [...boundaryPoints, boundaryPoints[0]] : boundaryPoints;
      const feature: Feature<Polygon> | null = points.length >= 4 ? { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [points] } } : null;
      boundarySource.setData({ type: 'FeatureCollection', features: feature ? [feature] : [] });
    }
    (map.getSource('boundary-points') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: boundaryPoints.map((point, i) => ({ type: 'Feature', properties: { index: i + 1 }, geometry: { type: 'Point', coordinates: point } })) });
    (map.getSource('sectors') as GeoJSONSource | undefined)?.setData(sectors);
  }

  return <div className="map-viewport"><div ref={container} className={`maplibre-container map-mode-${mode}`} aria-label={t('op.map')}/>{mapError&&<div className="map-error">{t(mapError)}</div>}</div>;
}
