'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, MapPin, Phone, ShieldCheck } from 'lucide-react';
import { Brand } from '@/components/brand';
import { LostLocationMap } from '@/components/lost/lost-location-map';
import { createClient } from '@/lib/supabase/client';
import { LanguageSwitcher } from '@/components/language-switcher';
import { useI18n } from '@/lib/i18n';

type Point={park_name:string;lat:number;lng:number;description:string};
export function QrParkPage({code}:{code:string}){
  const {t}=useI18n();
  const [point,setPoint]=useState<Point|null>(null);const [loading,setLoading]=useState(true);const [error,setError]=useState('');
  useEffect(()=>{let active=true;(async()=>{try{const {data,error}=await createClient().rpc('get_public_qr_point',{p_code:code});if(error)throw error;if(!data)throw new Error(t('qr.missing'));if(active)setPoint(data as Point)}catch(e){if(active)setError(e instanceof Error?e.message:t('qr.error'))}finally{if(active)setLoading(false)}})();return()=>{active=false}},[code]);
  return <main className="lost-page qr-park-page"><header className="workspace-header"><Brand/><div className="lost-header-actions"><LanguageSwitcher/><Link href="/" className="back-link"><ArrowLeft size={15}/> {t('nav.back')}</Link></div></header>{loading?<section className="lost-card">{t('qr.loading')}</section>:point?<><section className="lost-intro"><div className="section-kicker">{t('qr.kicker')}</div><h1>{point.park_name}</h1><p>{point.description||t('qr.description')}</p></section><section className="lost-card"><div className="qr-location-label"><MapPin size={15}/><span>{t('qr.location')}</span></div><LostLocationMap lat={point.lat} lng={point.lng}/><div className="qr-park-actions"><Link className="lost-start" href={`/lost?lat=${encodeURIComponent(point.lat)}&lng=${encodeURIComponent(point.lng)}`}>{t('qr.lost')}</Link><a className="lost-emergency" href="tel:112"><Phone size={17}/><span><b>{t('qr.call')}</b><small>{t('qr.emergency')}</small></span></a></div><p className="qr-public-note"><ShieldCheck size={13}/>{t('qr.privacy')}</p></section></>:<section className="lost-card"><h2>{t('qr.unavailable')}</h2><p>{error}</p><a className="lost-emergency" href="tel:112"><Phone size={17}/> {t('qr.call')}</a></section>}</main>;
}
