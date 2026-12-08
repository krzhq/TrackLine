'use client';

import { useState } from 'react';
import { Copy, Send, Share2 } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export function PublicShare({title}:{title:string}){
  const [message,setMessage]=useState('');
  const {t}=useI18n();
  async function share(){const url=window.location.href;try{if(navigator.share){await navigator.share({title,text:title,url});return}await navigator.clipboard.writeText(url);setMessage(t('public.copy'))}catch(error){if(error instanceof Error&&error.name!=='AbortError')setMessage(t('public.share.error'))}}
  async function copy(){try{await navigator.clipboard.writeText(window.location.href);setMessage(t('public.copy'))}catch{setMessage(t('public.copy.error'))}}
  function shareTelegram(){const url=`https://t.me/share/url?url=${encodeURIComponent(window.location.href)}&text=${encodeURIComponent(title)}`;window.open(url,'_blank','noopener,noreferrer')}
  return <div className="public-share"><button onClick={()=>void share()}><Share2 size={14}/> {t('public.share')}</button><button onClick={()=>void copy()} aria-label={t('public.copy')}><Copy size={14}/></button><button onClick={shareTelegram} aria-label={t('public.share')}><Send size={14}/></button>{message&&<small role="status">{message}</small>}</div>;
}
