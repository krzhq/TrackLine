'use client';

import { useEffect, useRef, useState } from 'react';
import { Map as MapLibre, NavigationControl, ScaleControl, type GeoJSONSource } from 'maplibre-gl';
import type { FeatureCollection, Feature, Geometry } from 'geojson';
import { createMapStyle } from '@/lib/maps/style';
import type { Annotation, Coordinates } from '@/lib/local/types';
import 'maplibre-gl/dist/maplibre-gl.css';

type Props = {
  point: Coordinates | null; annotations: Annotation[]; mode: 'pan'|'point'|'area'|'covered';
  draftPoints?: Coordinates[]; selectedId?: string;
  onPoint?: (point:Coordinates)=>void; onSelect?: (id:string)=>void;
};
export function SearchCanvas(props:Props) {
  const container=useRef<HTMLDivElement>(null);const mapRef=useRef<MapLibre|null>(null);const latest=useRef(props);latest.current=props;
  const [error,setError]=useState('');
  function sync(){
    const map=mapRef.current;if(!map?.getSource('annotations')||!map.getSource('origin')||!map.getSource('draft'))return;
    const p=latest.current;
    const features:Feature[] = p.annotations.map(annotation=>({type:'Feature',id:annotation.id,properties:{id:annotation.id,kind:annotation.kind,selected:annotation.id===p.selectedId},geometry:annotation.geometry}));
    (map.getSource('annotations') as GeoJSONSource)?.setData({type:'FeatureCollection',features});
    (map.getSource('origin') as GeoJSONSource)?.setData({type:'FeatureCollection',features:p.point?[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:p.point}}]:[]});
    const points=p.draftPoints||[];
    const draft:FeatureCollection={type:'FeatureCollection',features:[]};
    if(points.length>=3)draft.features.push({type:'Feature',properties:{},geometry:{type:'Polygon',coordinates:[[...points,points[0]]]}});
    if(points.length>=2)draft.features.push({type:'Feature',properties:{},geometry:{type:'LineString',coordinates:points}});
    points.forEach(point=>draft.features.push({type:'Feature',properties:{},geometry:{type:'Point',coordinates:point}}));
    (map.getSource('draft') as GeoJSONSource)?.setData(draft);
  }
  useEffect(()=>{
    if(!container.current)return;
    const empty:FeatureCollection={type:'FeatureCollection',features:[]};
    const map=new MapLibre({container:container.current,style:createMapStyle(),center:latest.current.point||[76.945,43.238],zoom:13,minZoom:3,maxZoom:19,attributionControl:{compact:false}});
    mapRef.current=map;map.addControl(new NavigationControl({showCompass:false}),'top-right');map.addControl(new ScaleControl({unit:'metric'}),'bottom-left');
    map.on('error',()=>setError('Не удалось загрузить часть карты. Проверьте подключение.'));
    map.on('load',()=>{
      setError('');
      map.addSource('annotations',{type:'geojson',data:empty});
      map.addLayer({id:'annotation-fill',type:'fill',source:'annotations',filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':['case',['==',['get','kind'],'covered'],'#7a8d51','#c2ad87'],'fill-opacity':['case',['get','selected'],.4,.22]}});
      map.addLayer({id:'annotation-outline',type:'line',source:'annotations',filter:['==',['geometry-type'],'Polygon'],paint:{'line-color':['case',['==',['get','kind'],'covered'],'#66734a','#9d865f'],'line-width':2}});
      map.addLayer({id:'annotation-points',type:'circle',source:'annotations',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':['case',['get','selected'],10,7],'circle-color':'#66734a','circle-stroke-color':'#fff','circle-stroke-width':3}});
      map.addSource('origin',{type:'geojson',data:empty});
      map.addLayer({id:'origin-halo',type:'circle',source:'origin',paint:{'circle-radius':16,'circle-color':'#20251c','circle-opacity':.12}});
      map.addLayer({id:'origin-point',type:'circle',source:'origin',paint:{'circle-radius':7,'circle-color':'#20251c','circle-stroke-color':'#fff','circle-stroke-width':3}});
      map.addSource('draft',{type:'geojson',data:empty});
      map.addLayer({id:'draft-fill',type:'fill',source:'draft',filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':'#66734a','fill-opacity':.2}});
      map.addLayer({id:'draft-line',type:'line',source:'draft',filter:['==',['geometry-type'],'LineString'],paint:{'line-color':'#66734a','line-width':2,'line-dasharray':[2,2]}});
      map.addLayer({id:'draft-point',type:'circle',source:'draft',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':5,'circle-color':'#66734a','circle-stroke-color':'#fff','circle-stroke-width':2}});
      sync();
    });
    map.on('click',event=>{
      const p=latest.current;
      if(p.mode!=='pan'){p.onPoint?.([event.lngLat.lng,event.lngLat.lat]);return}
      if(!map.isStyleLoaded())return;
      const features=map.queryRenderedFeatures(event.point,{layers:['annotation-points','annotation-fill']});
      const id=features[0]?.properties?.id;if(id)p.onSelect?.(String(id));
    });
    const observer=new ResizeObserver(()=>map.resize());observer.observe(container.current);
    return()=>{observer.disconnect();map.remove();mapRef.current=null};
  },[]);
  useEffect(()=>{sync()},[props.annotations,props.point,props.draftPoints,props.selectedId]);
  useEffect(()=>{const map=mapRef.current;if(map)map.getCanvas().style.cursor=props.mode==='pan'?'grab':'crosshair'},[props.mode]);
  useEffect(()=>{const map=mapRef.current;if(map&&props.point&&!map.getBounds().contains(props.point))map.flyTo({center:props.point,zoom:14,duration:700})},[props.point]);
  return <div className="tl-canvas"><div ref={container} className="tl-map" aria-label="Карта 2ГИС"/>{error&&<div className="tl-map-error">{error}</div>}</div>;
}
