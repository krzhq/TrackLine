import { setWorkerUrl, type StyleSpecification } from 'maplibre-gl';

export function createMapStyle(): StyleSpecification {
  setWorkerUrl(new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).toString());
  return {
    version: 8,
    glyphs: 'https://fonts.openmaptiles.org/{fontstack}/{range}.pbf',
    sources: {
      '2gis': {
        type: 'raster',
        tiles: [`${window.location.origin}/api/maps/tiles/{z}/{x}/{y}`],
        tileSize: 256,
        maxzoom: 19,
        attribution: '© <a href="https://2gis.kz" target="_blank" rel="noopener noreferrer">2ГИС</a>',
      },
    },
    layers: [{ id: '2gis-tiles', type: 'raster', source: '2gis', minzoom: 0, maxzoom: 22 }],
  };
}
