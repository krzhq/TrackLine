'use client';

import Link from 'next/link';
import { useEffect, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { api, useAccount } from '@/lib/local/client';
import type { SearchSummary } from '@/lib/local/types';

export const statusLabels = {pending:'На проверке',active:'Идёт поиск',rejected:'Отклонён',closed:'Завершён'};
export function NowPage() {
  const {user}=useAccount();const router=useRouter();
  const [searches,setSearches]=useState<SearchSummary[]>([]);const [loading,setLoading]=useState(true);
  const [tab,setTab]=useState('active');const [query,setQuery]=useState('');const [error,setError]=useState('');const [busy,setBusy]=useState('');
  const load=useCallback(async()=>{try{const data=await api<{searches:SearchSummary[]}>('searches');setSearches(data.searches)}catch(e){setError((e as Error).message)}finally{setLoading(false)}},[]);
  useEffect(()=>{void load();const timer=setInterval(()=>void load(),4000);return()=>clearInterval(timer)},[load,user?.id]);
  const mine=searches.filter(s=>s.isMember&&['active','pending'].includes(s.status));
  const filtered=searches.filter(s=>tab==='review'?s.status==='pending':tab==='mine'?s.isMember||s.creatorId===user?.id:s.status==='active').filter(s=>(s.name+' '+s.area).toLowerCase().includes(query.toLowerCase()));
  async function join(id:string){if(!user){router.push(`/auth?next=${encodeURIComponent(`/searches/${id}`)}`);return}setBusy(id);setError('');try{await api(`searches/${id}/join`,{});router.push(`/searches/${id}`)}catch(e){setError((e as Error).message)}finally{setBusy('')}}
  return <main className="tl-page"><div className="tl-page-title"><div><span className="tl-overline">Trackline</span><h1>Сейчас</h1><p>Доступные поиски и ваша команда.</p></div><Link className="track-primary" href="/searches/new">Создать поиск</Link></div>
    <div className="tl-list-toolbar"><div className="tl-tabs"><button className={tab==='active'?'active':''} onClick={()=>setTab('active')}>Все поиски</button>{user&&<button className={tab==='mine'?'active':''} onClick={()=>setTab('mine')}>Мои <span>{mine.length}/3</span></button>}{user?.role==='coordinator'&&<button className={tab==='review'?'active':''} onClick={()=>setTab('review')}>На проверке <span>{searches.filter(s=>s.status==='pending').length}</span></button>}</div><input className="tl-search-input" aria-label="Найти поиск" placeholder="Имя, город или район" value={query} onChange={e=>setQuery(e.target.value)}/></div>
    {error&&<p className="tl-feedback tl-error" role="alert">{error}</p>}
    {loading?<div className="tl-empty">Загрузка поисков…</div>:filtered.length?<div className="tl-search-grid">{filtered.map(search=><article className="tl-search-card" key={search.id}><div className="tl-card-top"><span className={`tl-status ${search.status}`}>{statusLabels[search.status]}</span><span className="tl-muted">{search.memberCount} в команде</span></div><h2><Link href={`/searches/${search.id}`}>{search.name}</Link></h2><p className="tl-card-location">{search.age!==null?`${search.age} лет · `:''}{search.area||'Точка на карте'}</p><p className="tl-card-description">{search.description||search.clothing||'Подробности в поиске.'}</p><div className="tl-card-bottom"><span>{search.creatorName}</span>{search.isMember||user?.role==='coordinator'?<Link className="tl-button" href={`/searches/${search.id}`}>{search.status==='pending'&&user?.role==='coordinator'?'Рассмотреть':'Открыть поиск'}</Link>:<button className="tl-button" disabled={busy===search.id} onClick={()=>void join(search.id)}>{busy===search.id?'Подключаем…':'Присоединиться'}</button>}</div></article>)}</div>:<div className="tl-empty"><h2>{tab==='review'?'Все заявки рассмотрены':tab==='mine'?'У вас пока нет поисков':'Сейчас нет активных поисков'}</h2><p>{tab==='active'?'Новые поиски появятся здесь после проверки координатором.':tab==='mine'?'Создайте заявку или присоединитесь к поиску.':'Новые заявки будут появляться здесь.'}</p>{tab!=='review'&&<Link className="track-secondary" href="/searches/new">Создать поиск</Link>}</div>}
  </main>;
}
