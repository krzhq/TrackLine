'use client';

import { createMapStyle } from '@/lib/maps/style';

import { useEffect, useRef, useState } from 'react';
import { Map as MapLibre, NavigationControl, Popup, type Map as MapLibreMap } from 'maplibre-gl';
import type { Feature, FeatureCollection, Point } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useI18n } from '@/lib/i18n';

type Area={coarse_area:string;grid_cell:string;count:number;lng:number;lat:number};
export function CityHeatmap({areas}:{areas:Area[]}){
  const {t,locale}=useI18n();
  const container=useRef<HTMLDivElement>(null),mapRef=useRef<MapLibreMap|null>(null),areasRef=useRef(areas),[error,setError]=useState('');areasRef.current=areas;
  useEffect(()=>{if(!container.current)return;const empty:FeatureCollection={type:'FeatureCollection',features:[]};const map=new MapLibre({container:container.current,center:[76.9,43.2],zoom:8,minZoom:3,maxZoom:15,attributionControl:{compact:true},style:createMapStyle()});mapRef.current=map;map.addControl(new NavigationControl({showCompass:false}),'top-right');map.on('error',()=>setError('city.map.error'));map.on('load',()=>{map.addSource('city-cells',{type:'geojson',data:empty});map.addLayer({id:'city-cell-circles',type:'circle',source:'city-cells',paint:{'circle-radius':['step',['get','count'],7,5,11,10,16,20,22],'circle-color':['step',['get','count'],'#869681',5,'#b9a274',10,'#bf775b',20,'#88473f'],'circle-opacity':.72,'circle-stroke-color':'#fffdf4','circle-stroke-width':1.5}});updateCityCells(map,areasRef.current)});map.on('click','city-cell-circles',event=>{const feature=event.features?.[0];const name=feature?.properties?.coarse_area;const count=feature?.properties?.count;if(name&&count)new Popup({closeButton:true,offset:9}).setLngLat(event.lngLat).setText(`${name} · ${count} ${t('city.map.cases')}`).addTo(map)});map.on('mouseenter','city-cell-circles',()=>{map.getCanvas().style.cursor='pointer'});map.on('mouseleave','city-cell-circles',()=>{map.getCanvas().style.cursor=''});return()=>{map.remove();mapRef.current=null}},[t,locale]);
  useEffect(()=>{if(mapRef.current?.isStyleLoaded())updateCityCells(mapRef.current,areas)},[areas]);
  return <div className="city-heatmap-frame"><div className="city-heatmap-map" ref={container} aria-label={t('city.map.aria')}/>{error&&<div className="city-heatmap-error">{t(error)}</div>}</div>;
}

function updateCityCells(map:MapLibreMap,areas:Area[]){const features:Feature<Point,{coarse_area:string;count:number}>[]=areas.map(area=>({type:'Feature',properties:{coarse_area:area.coarse_area,count:area.count},geometry:{type:'Point',coordinates:[area.lng,area.lat]}}));(map.getSource('city-cells') as import('maplibre-gl').GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features});if(features.length){const lons=areas.map(a=>a.lng),lats=areas.map(a=>a.lat);map.fitBounds([[Math.min(...lons)-.05,Math.min(...lats)-.05],[Math.max(...lons)+.05,Math.max(...lats)+.05]],{padding:45,maxZoom:11,duration:0})}}
