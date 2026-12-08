'use client';

import { createMapStyle } from '@/lib/maps/style';

import { useEffect, useRef } from 'react';
import { Map as MapLibre, NavigationControl, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import type { FeatureCollection } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useI18n } from '@/lib/i18n';

export function LostLocationMap({lat,lng}:{lat:number;lng:number}){
  const {t}=useI18n();
  const container=useRef<HTMLDivElement>(null),map=useRef<MapLibreMap|null>(null),point=useRef<[number,number]>([lng,lat]);point.current=[lng,lat];
  useEffect(()=>{if(!container.current)return;const empty:FeatureCollection={type:'FeatureCollection',features:[]};const instance=new MapLibre({container:container.current,center:[lng,lat],zoom:16,minZoom:3,maxZoom:19,attributionControl:{compact:false},style:createMapStyle()});map.current=instance;instance.addControl(new NavigationControl({showCompass:false}),'top-right');instance.on('load',()=>{instance.addSource('lost-point',{type:'geojson',data:empty});instance.addLayer({id:'lost-halo',type:'circle',source:'lost-point',paint:{'circle-radius':22,'circle-color':'#bf624c','circle-opacity':.2}});instance.addLayer({id:'lost-marker',type:'circle',source:'lost-point',paint:{'circle-radius':9,'circle-color':'#bf624c','circle-stroke-color':'#fffdf2','circle-stroke-width':3}});(instance.getSource('lost-point') as GeoJSONSource).setData({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:point.current}}]})});return()=>{instance.remove();map.current=null}},[]);
  useEffect(()=>{const instance=map.current;if(!instance?.isStyleLoaded())return;(instance.getSource('lost-point') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[lng,lat]}}]});instance.easeTo({center:[lng,lat],duration:400})},[lat,lng]);
  return <div className="lost-map" ref={container} aria-label={t('lost.map.aria')}/>;
}
