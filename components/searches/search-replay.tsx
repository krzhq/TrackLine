'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Pause, Play, RotateCcw } from 'lucide-react';
import { buffer } from '@turf/buffer';
import { union } from '@turf/union';
import type { Feature, FeatureCollection, Geometry, LineString, Point, Polygon, MultiPolygon } from 'geojson';
import { RealtimeTrackMap } from '@/components/map/realtime-track-map';
import { Brand } from '@/components/brand';
import { createClient } from '@/lib/supabase/client';
import { useI18n } from '@/lib/i18n';
import { LanguageSwitcher } from '@/components/language-switcher';

type ReplayPoint = { track_id:string; volunteer_id:string; name:string; lat:number; lng:number; recorded_at:string };
type ReplayFinding = { id:string; kind:string; note:string; is_important:boolean; created_at:string; lng:number; lat:number };
type ReplayState = { points:ReplayPoint[]; findings:ReplayFinding[]; live:Record<string,unknown> };
const EMPTY:FeatureCollection={type:'FeatureCollection',features:[]};

export function SearchReplay({searchId}:{searchId:string}) {
  const {t,locale}=useI18n();
  const [data,setData]=useState<ReplayState|null>(null);const [error,setError]=useState('');const [loading,setLoading]=useState(true);
  const [cursor,setCursor]=useState(0);const [speed,setSpeed]=useState(1);const [playing,setPlaying]=useState(false);
  useEffect(()=>{let active=true;(async()=>{try{const client=createClient();const {data:userData}=await client.auth.getUser();if(!userData.user)throw new Error(t('replay.signin'));const [replay,live]=await Promise.all([client.rpc('get_search_replay_data',{p_search_id:searchId}),client.rpc('get_search_live_state',{p_search_id:searchId})]);if(replay.error)throw replay.error;if(live.error)throw live.error;const value=replay.data as {points:ReplayPoint[];findings:ReplayFinding[]};if(active){const points=value.points||[];setData({points,findings:value.findings||[],live:live.data as Record<string,unknown>});setCursor(points.length?new Date(points[0].recorded_at).getTime():0)}}catch(e){if(active)setError(e instanceof Error?e.message:t('replay.error'))}finally{if(active)setLoading(false)}})();return()=>{active=false}},[searchId]);
  const start=data?.points.length?new Date(data.points[0].recorded_at).getTime():0;const end=data?.points.length?new Date(data.points[data.points.length-1].recorded_at).getTime():0;
  useEffect(()=>{if(!playing||end<=start){return}const timer=window.setInterval(()=>setCursor(value=>{const next=value+1000*speed;if(next>=end){setPlaying(false);return end}return next}),250);return()=>window.clearInterval(timer)},[playing,speed,start,end]);
  const frame=useMemo(()=>{
    const points=(data?.points||[]).filter(point=>new Date(point.recorded_at).getTime()<=cursor);
    const byTrack=new Map<string,ReplayPoint[]>();for(const point of points){const list=byTrack.get(point.track_id)||[];list.push(point);byTrack.set(point.track_id,list)}
    const volunteers=new Map<string,ReplayPoint>();for(const point of points){const previous=volunteers.get(point.volunteer_id);if(!previous||point.recorded_at>previous.recorded_at)volunteers.set(point.volunteer_id,point)}
    const tracks=[...byTrack.entries()].flatMap(([id,list])=>list.length>1?[{id,volunteer_id:list[0].volunteer_id,name:list[0].name,geometry:{type:'LineString',coordinates:list.map(p=>[p.lng,p.lat])} as LineString}]:[]);
    const live=data?.live as {coverage?:Geometry|null;sectors?:Array<Feature<Polygon|MultiPolygon,{id:string;code:string;status:string;coverage_pct:number;assigned_to:string|null}>>;search?:{coverage_radius_m?:number}}|undefined;
    const radius=live?.search?.coverage_radius_m||15;
    const buffers=tracks.map(track=>buffer({type:'Feature',properties:{},geometry:track.geometry},radius,{units:'meters'})).filter((feature):feature is Feature<Polygon|MultiPolygon>=>!!feature);
    let coverage:Geometry|null=null;if(buffers.length===1)coverage=buffers[0].geometry;else if(buffers.length>1){try{coverage=union({type:'FeatureCollection',features:buffers})?.geometry||null}catch{coverage=null}}
    const findings=(data?.findings||[]).filter(item=>new Date(item.created_at).getTime()<=cursor).map(item=>({type:'Feature',properties:{id:item.id,kind:item.kind,note:item.note,is_important:item.is_important,photo_path:null},geometry:{type:'Point',coordinates:[item.lng,item.lat]}} as Feature<Point,{id:string;kind:string;note:string;is_important:boolean;photo_path:null}>));
    return {tracks,volunteers:[...volunteers.values()].map(p=>({id:p.volunteer_id,name:p.name,lat:p.lat,lng:p.lng,last_position_at:p.recorded_at})),coverage,sectors:live?.sectors||[],findings};
  },[data,cursor]);
  const shownCoverage=frame.coverage;
  const percent=end>start?Math.round((cursor-start)/(end-start)*100):0;
  return <main className="volunteer-page replay-page"><header className="workspace-header"><Brand/><div className="lost-header-actions"><LanguageSwitcher/><Link href={`/searches/${searchId}`} className="back-link"><ArrowLeft size={15}/> {t('replay.back')}</Link></div></header><div className="operation-title replay-title"><div><div className="section-kicker">{t('replay.kicker')}</div><h1>{t('replay.title')}</h1><p>{t('replay.intro')}</p></div></div>
    {loading?<div className="operation-loading">{t('replay.loading')}</div>:error?<section className="access-card"><h2>{t('replay.unavailable')}</h2><p>{error}</p></section>:!data?.points.length?<section className="access-card"><h2>{t('replay.empty')}</h2><p>{t('replay.empty.text')}</p></section>:<><section className="operation-map-card replay-map"><RealtimeTrackMap coverage={shownCoverage} lastSeen={null} prediction={null} gaps={[]} sectors={frame.sectors} tracks={frame.tracks} volunteers={frame.volunteers} pairLinks={[]} now={cursor} localTrackId={null} localPositions={[]} findings={frame.findings} sos={[]}/></section><section className="team-list-card replay-controls"><div className="replay-time-row"><span>{new Date(cursor).toLocaleString(locale,{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'})}</span><span>{percent}%</span></div><input aria-label={t('replay.seek')} type="range" min={start} max={Math.max(start+1,end)} value={cursor} onChange={e=>{setPlaying(false);setCursor(Number(e.target.value))}}/><div className="replay-buttons"><button className="small-action" onClick={()=>{setCursor(start);setPlaying(false)}}><RotateCcw size={14}/> {t('replay.start')}</button><button className="button button-dark" onClick={()=>setPlaying(value=>!value)}>{playing?<Pause size={15}/>:<Play size={15}/>} {playing?t('replay.pause'):t('replay.play')}</button><label>{t('replay.speed')}<select value={speed} onChange={e=>setSpeed(Number(e.target.value))}><option value={1}>×1</option><option value={4}>×4</option><option value={16}>×16</option></select></label></div><small className="model-note">{t('replay.explanation')}</small></section><section className="team-list-card replay-events"><b>{t('replay.events')}</b><small>{frame.tracks.length} {t('replay.tracks')} · {frame.findings.length} {t('replay.findings')} · {frame.volunteers.length} {t('replay.positions')}</small></section></>}
  </main>;
}
