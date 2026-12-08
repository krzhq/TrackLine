'use client';

import { useEffect, useState } from 'react';
import { Download, MapPin, ShieldCheck } from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { CityHeatmap } from './city-heatmap';
import { useI18n } from '@/lib/i18n';

type Area={coarse_area:string;grid_cell:string;count:number;lng:number;lat:number};
type Recommendation={coarse_area:string;period_start:string;period_end:string;incident_count:number;recommendation:string};
type Analytics={minimum_incidents:number;search_count:number;average_duration_min:number|null;average_coverage_pct:number|null;areas:Area[];recommendations:Recommendation[]};
export function CityAnalytics(){
  const {t,locale}=useI18n();
  const [data,setData]=useState<Analytics|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState('');const [threshold,setThreshold]=useState('5');const [saving,setSaving]=useState(false);const [notice,setNotice]=useState('');
  async function load(){try{const {data,error}=await createClient().rpc('get_city_analytics');if(error)throw error;const value=data as Analytics;setData(value);setThreshold(String(value.minimum_incidents))}catch(e){setError(e instanceof Error?e.message:t('city.error'))}finally{setLoading(false)}}
  useEffect(()=>{void load()},[]);
  async function saveThreshold(){setNotice('');const value=Number(threshold);if(!Number.isInteger(value)||value<2||value>100){setNotice(t('city.threshold.error'));return}setSaving(true);const {error}=await createClient().rpc('set_city_minimum_incidents',{p_minimum:value});if(error)setNotice(error.message);else{setNotice(t('city.threshold.saved'));await load()}setSaving(false)}
  if(loading)return <div className="city-empty"><h2>{t('city.loading')}</h2></div>;
  if(error)return <div className="city-empty"><h2>{t('city.error')}</h2><p>{error}</p><button className="small-action" onClick={()=>{setLoading(true);setError('');void load()}}>{t('city.retry')}</button></div>;
  if(!data||data.search_count===0)return <div className="city-empty"><div className="section-kicker">{t('city.empty.kicker')}</div><h2>{t('city.empty.title')}</h2><p>{t('city.empty.text')}</p><div><ShieldCheck size={15}/>{t('city.empty.privacy')}</div></div>;
  return <><div className="city-stats"><div className="city-stat"><MapPin/><span>{t('city.search_count')}</span><b>{data.search_count}</b></div><div className="city-stat"><span>{t('city.avg_duration')}</span><b>{data.average_duration_min===null?'—':`${data.average_duration_min} ${locale==='ru'?'мин':locale==='kk'?'мин':'min'}`}</b></div><div className="city-stat"><span>{t('city.avg_coverage')}</span><b>{data.average_coverage_pct===null?'—':`${data.average_coverage_pct}%`}</b></div></div>
    <div className="city-live-grid"><section className="city-live-map"><div className="city-section-title"><b>{t('city.heatmap')}</b><small>{t('city.heatmap.subtitle')}</small></div><CityHeatmap areas={data.areas}/><div className="city-privacy"><ShieldCheck size={13}/>{t('city.map.privacy')}</div></section><section className="city-live-side"><div className="city-section-title"><b>{t('city.areas')}</b><small>{t('city.areas.subtitle')}</small></div>{data.areas.length?data.areas.slice().sort((a,b)=>b.count-a.count).slice(0,8).map(area=><div className="city-area-row" key={area.grid_cell}><span>{area.coarse_area}</span><b>{area.count}</b></div>):<div className="city-quiet">{t('city.no_areas')}</div>}<label className="city-threshold">{t('city.threshold')}<input type="number" min="2" max="100" value={threshold} onChange={e=>setThreshold(e.target.value)}/></label><button className="small-action" disabled={saving} onClick={()=>void saveThreshold()}>{saving?t('city.saving'):t('city.save_threshold')}</button>{notice&&<small className="city-notice" role="status">{notice}</small>}</section></div>
    <section className="city-recommendations"><div className="city-section-title"><b>{t('city.recommendations')}</b><small>{t('city.recommendations.subtitle')}</small></div>{data.recommendations.length?data.recommendations.map((item,i)=><article key={`${item.coarse_area}-${item.period_start}-${i}`}><span>{item.incident_count} {t('city.cases')} · {new Date(item.period_start).toLocaleDateString(locale)} — {new Date(item.period_end).toLocaleDateString(locale)}</span><p>{item.recommendation}</p></article>):<div className="city-quiet">{t('city.recommendations.empty')}</div>}</section>
    <button className="city-print" onClick={()=>window.print()}><Download size={14}/>{t('city.print')}</button></>;
}
