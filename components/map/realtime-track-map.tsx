'use client';

import { createMapStyle } from '@/lib/maps/style';

import { useEffect, useRef, useState } from 'react';
import { Map as MapLibre, NavigationControl, ScaleControl, type GeoJSONSource, type Map as MapLibreMap } from 'maplibre-gl';
import { circle } from '@turf/circle';
import type { Feature, FeatureCollection, Geometry, LineString, MultiPolygon, Point, Polygon } from 'geojson';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LngLat } from './search-operation-map';
import { useI18n } from '@/lib/i18n';

type Sector = Feature<Polygon | MultiPolygon, { id:string;code: string; status: string; coverage_pct: number; assigned_to: string | null; terrain?:string; confidence?:number|null }>;
type Volunteer = { id: string; name: string; lat: number | null; lng: number | null; last_position_at: string | null };
type Track = { id: string; volunteer_id: string; name: string; color?: string; geometry: LineString | null };
type Finding = Feature<Point,{id:string;kind:string;note:string;is_important:boolean;photo_path:string|null}>;
type SosFeature = Feature<Point,{id:string;volunteer_id:string;message:string;resolved_at:string|null}>;
type Prediction = { center:[number,number]; r50:number; r75:number; r95:number } | null;
type GapFeature = Feature<Polygon|MultiPolygon,{id:string;area_m2:number;priority:number;status:string;assigned_to:string|null}>;
type PairLink={id:string;lng_a:number|null;lat_a:number|null;lng_b:number|null;lat_b:number|null};
type Props = { coverage: Geometry | null; now: number; lastSeen: [number,number] | null; prediction:Prediction; gaps:GapFeature[]; sectors: Sector[]; tracks: Track[]; volunteers: Volunteer[]; pairLinks:PairLink[]; localTrackId: string | null; localPositions: LngLat[]; findings: Finding[]; sos: SosFeature[] };

const palette = ['#c96e4d','#507b66','#657a9a','#9a754b','#846d98','#628487'];
function colorFor(id: string) { let hash=0; for(let i=0;i<id.length;i++) hash=(hash*31+id.charCodeAt(i))|0; return palette[Math.abs(hash)%palette.length]; }
const empty: FeatureCollection = { type:'FeatureCollection',features:[] };

export function RealtimeTrackMap({coverage,lastSeen,prediction,gaps,sectors,tracks,volunteers,pairLinks,now,localTrackId,localPositions,findings,sos}:Props) {
  const {t}=useI18n();
  const container=useRef<HTMLDivElement>(null),mapRef=useRef<MapLibreMap|null>(null),[error,setError]=useState('');
  const data=useRef({coverage,lastSeen,prediction,gaps,sectors,tracks,volunteers,pairLinks,now,localTrackId,localPositions,findings,sos});data.current={coverage,lastSeen,prediction,gaps,sectors,tracks,volunteers,pairLinks,now,localTrackId,localPositions,findings,sos};
  useEffect(()=>{
    if(!container.current)return;
    const map=new MapLibre({container:container.current,center:[76.945,43.238],zoom:13,minZoom:3,maxZoom:19,attributionControl:{compact:false},style:createMapStyle()});
    mapRef.current=map;map.addControl(new NavigationControl({showCompass:false}),'top-right');map.addControl(new ScaleControl({maxWidth:100,unit:'metric'}),'bottom-left');
    map.on('error',()=>setError(t('map.error')));
    map.on('load',()=>{map.addSource('coverage',{type:'geojson',data:empty});map.addLayer({id:'coverage-fill',type:'fill',source:'coverage',paint:{'fill-color':'#81a17b','fill-opacity':.32}});map.addLayer({id:'coverage-line',type:'line',source:'coverage',paint:{'line-color':'#668764','line-width':1.3,'line-opacity':.6}});map.addSource('last-seen',{type:'geojson',data:empty});map.addSource('prediction',{type:'geojson',data:empty});map.addLayer({id:'prediction-fill',type:'fill',source:'prediction',paint:{'fill-color':['match',['get','tier'],'50','#d3a778','75','#dda675','#d88770'],'fill-opacity':['match',['get','tier'],'50',.12,'75',.08,.045]}});map.addLayer({id:'prediction-line',type:'line',source:'prediction',paint:{'line-color':['match',['get','tier'],'50','#b1875c','75','#b9825e','#b56859'],'line-width':1,'line-dasharray':[2,2]}});map.addLayer({id:'last-seen-halo',type:'circle',source:'last-seen',paint:{'circle-radius':14,'circle-color':'#d78560','circle-opacity':.2}});map.addLayer({id:'last-seen-point',type:'circle',source:'last-seen',paint:{'circle-radius':6,'circle-color':'#d78560','circle-stroke-width':2.5,'circle-stroke-color':'#fffdf6'}});const hatchCanvas=document.createElement('canvas');hatchCanvas.width=8;hatchCanvas.height=8;const hatchContext=hatchCanvas.getContext('2d');if(hatchContext){hatchContext.clearRect(0,0,8,8);hatchContext.strokeStyle='#c84f45';hatchContext.lineWidth=2;hatchContext.beginPath();hatchContext.moveTo(-2,8);hatchContext.lineTo(8,-2);hatchContext.stroke();map.addImage('gap-hatch',hatchContext.getImageData(0,0,8,8));}map.addSource('gaps',{type:'geojson',data:empty});map.addLayer({id:'gap-fill',type:'fill',source:'gaps',paint:{'fill-pattern':'gap-hatch','fill-opacity':.72}});map.addLayer({id:'gap-outline',type:'line',source:'gaps',paint:{'line-color':'#c84f45','line-width':1.4,'line-dasharray':[2,1]}});map.addSource('sectors',{type:'geojson',data:empty});map.addLayer({id:'sector-fill',type:'fill',source:'sectors',paint:{'fill-color':['match',['get','status'],'checked','#78a477','in_progress','#b7c78d','checked_poorly','#cb9779','#e4e7da'],'fill-opacity':['match',['get','status'],'checked',.32,'in_progress',.21,'checked_poorly',.3,.08]}});const lowCanvas=document.createElement('canvas');lowCanvas.width=8;lowCanvas.height=8;const lowContext=lowCanvas.getContext('2d');if(lowContext){lowContext.clearRect(0,0,8,8);lowContext.strokeStyle='#a16f49';lowContext.lineWidth=2;lowContext.beginPath();lowContext.moveTo(-2,8);lowContext.lineTo(8,-2);lowContext.stroke();map.addImage('low-confidence-hatch',lowContext.getImageData(0,0,8,8));}map.addLayer({id:'sector-low-confidence',type:'fill',source:'sectors',filter:['all',['has','confidence'],['<',['get','confidence'],60]],paint:{'fill-pattern':'low-confidence-hatch','fill-opacity':.72}});map.addLayer({id:'sector-outline',type:'line',source:'sectors',paint:{'line-color':['match',['get','status'],'checked','#548254','in_progress','#85975d','checked_poorly','#ad7458','#96a08c'],'line-width':1}});map.addSource('tracks',{type:'geojson',data:empty});map.addLayer({id:'track-lines',type:'line',source:'tracks',layout:{'line-cap':'round','line-join':'round'},paint:{'line-color':['get','color'],'line-width':3,'line-opacity':.82}});map.addSource('pair-links',{type:'geojson',data:empty});map.addLayer({id:'pair-link-lines',type:'line',source:'pair-links',layout:{'line-cap':'round'},paint:{'line-color':'#68517f','line-width':2,'line-dasharray':[1.5,1.5],'line-opacity':.8}});map.addSource('findings',{type:'geojson',data:empty});map.addLayer({id:'finding-points',type:'circle',source:'findings',paint:{'circle-radius':['case',['get','is_important'],8,6],'circle-color':['match',['get','kind'],'item','#c58d49','trace','#708b64','witness','#62849c','hazard','#b76348','#8a8061'],'circle-stroke-color':'#fffdf6','circle-stroke-width':2}});map.addSource('sos',{type:'geojson',data:empty});map.addLayer({id:'sos-points',type:'circle',source:'sos',paint:{'circle-radius':10,'circle-color':'#bd493e','circle-stroke-color':'#fff4ef','circle-stroke-width':3}});map.addSource('volunteers',{type:'geojson',data:empty});map.addLayer({id:'volunteer-circles',type:'circle',source:'volunteers',paint:{'circle-radius':8,'circle-color':['case',['get','stale'],'#92958e',['get','color']],'circle-stroke-width':2.5,'circle-stroke-color':'#fffdf6'}});map.addLayer({id:'volunteer-labels',type:'symbol',source:'volunteers',layout:{'text-field':['get','name'],'text-size':10,'text-offset':[0,1.7],'text-anchor':'top'},paint:{'text-color':'#273128','text-halo-color':'#fffdf2','text-halo-width':1.6}});update();});
    return()=>{map.remove();mapRef.current=null};
  },[]);
  useEffect(()=>{update()},[coverage,lastSeen,prediction,gaps,sectors,tracks,volunteers,pairLinks,now,localTrackId,localPositions,findings,sos]);
  function update(){const map=mapRef.current;if(!map?.isStyleLoaded())return;const d=data.current;
    const coverageFeatures=d.coverage?[{type:'Feature',properties:{},geometry:d.coverage} as Feature]:[];
    (map.getSource('coverage') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:coverageFeatures});
    (map.getSource('last-seen') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:d.lastSeen?[{type:'Feature',properties:{},geometry:{type:'Point',coordinates:d.lastSeen}}]:[]});
    const estimate=d.prediction;const predictionFeatures=estimate?[{...circle(estimate.center,estimate.r95/1000,{steps:64,units:'kilometers'}),properties:{tier:'95'}},{...circle(estimate.center,estimate.r75/1000,{steps:64,units:'kilometers'}),properties:{tier:'75'}},{...circle(estimate.center,estimate.r50/1000,{steps:64,units:'kilometers'}),properties:{tier:'50'}}]:[];(map.getSource('prediction') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:predictionFeatures});
    (map.getSource('sectors') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:d.sectors});
    (map.getSource('gaps') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:d.gaps});
    const lineFeatures:Feature<LineString,{color:string}>[]=[];
    d.tracks.forEach(t=>{if(t.geometry && t.geometry.coordinates.length>1)lineFeatures.push({type:'Feature',properties:{color:colorFor(t.volunteer_id)},geometry:t.geometry})});
    if(d.localTrackId&&d.localPositions.length>1)lineFeatures.push({type:'Feature',properties:{color:'#d78560'},geometry:{type:'LineString',coordinates:d.localPositions}});
    (map.getSource('tracks') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:lineFeatures});
    const pairFeatures:Feature<LineString,{pair_id:string}>[]=d.pairLinks.filter(pair=>pair.lng_a!==null&&pair.lat_a!==null&&pair.lng_b!==null&&pair.lat_b!==null).map(pair=>({type:'Feature',properties:{pair_id:pair.id},geometry:{type:'LineString',coordinates:[[pair.lng_a!,pair.lat_a!],[pair.lng_b!,pair.lat_b!]]}}));
    (map.getSource('pair-links') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:pairFeatures});
    const points:Feature<Point,{id:string;name:string;color:string;stale:boolean}>[]=d.volunteers.filter(v=>v.lat!==null&&v.lng!==null).map(v=>({type:'Feature',properties:{id:v.id,name:v.name,color:colorFor(v.id),stale:!v.last_position_at||now-new Date(v.last_position_at).getTime()>120000},geometry:{type:'Point',coordinates:[v.lng!,v.lat!]}}));
    (map.getSource('findings') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:d.findings});
    (map.getSource('sos') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:d.sos});
    (map.getSource('volunteers') as GeoJSONSource|undefined)?.setData({type:'FeatureCollection',features:points});
    if(points.length&&!map.isMoving()&&(map.getZoom()===13)){const coords=points.map(p=>p.geometry.coordinates);const lons=coords.map(c=>c[0]),lats=coords.map(c=>c[1]);map.fitBounds([[Math.min(...lons)-.003,Math.min(...lats)-.003],[Math.max(...lons)+.003,Math.max(...lats)+.003]],{padding:55,maxZoom:15,duration:0})}
  }
  return <div className="realtime-map-frame"><div ref={container} className="realtime-map" aria-label={t('op.map')}/>{error&&<div className="map-error">{error}</div>}</div>;
}
