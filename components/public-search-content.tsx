'use client';

import Link from 'next/link';
import { ArrowLeft, ShieldCheck, Users } from 'lucide-react';
import { Brand } from '@/components/brand';
import { LanguageSwitcher } from '@/components/language-switcher';
import { PublicShare } from '@/components/public-share';
import { useI18n } from '@/lib/i18n';

type PublicSearch={public_code:string;status:'active'|'found';public_area:string;started_at:string;volunteer_count:number};

export function PublicSearchContent({search}:{search:PublicSearch|null}){
  const {t,locale}=useI18n();
  return <main className="public-page"><header className="workspace-header"><Brand/><div className="lost-header-actions"><LanguageSwitcher/><Link href="/" className="back-link"><ArrowLeft size={15}/> {t('nav.back')}</Link></div></header><section className="public-card"><div className="section-kicker"><span className="eyebrow-pulse"/> {t('public.kicker')}</div>{search?<><h1>{search.status==='active'?t('public.active'):t('public.found')}</h1><p className="page-intro">{t('public.intro')}</p><div className="public-area-summary"><b>{search.public_area||t('public.area')}</b></div><div className="public-search-stats"><span><Users size={14}/>{search.volunteer_count} {t('public.volunteers')}</span><span>{t('public.started')} {new Date(search.started_at).toLocaleDateString(locale)}</span></div><PublicShare title={`Trackline${search.public_area?` · ${search.public_area}`:''}`}/><div className="public-footer"><span><ShieldCheck size={15}/> {t('public.privacy')}</span><span>{t('public.code')} · {search.public_code}</span></div></>:<div className="public-empty"><h1>{t('public.unavailable')}</h1><p>{t('public.invalid')}</p></div>}</section></main>;
}
