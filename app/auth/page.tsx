'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import { TrackWordmark } from '@/components/track-wordmark';
import { api } from '@/lib/local/client';
import { useI18n } from '@/lib/i18n';

export default function AuthPage() {
  const {t,locale}=useI18n();
  const [mode, setMode] = useState<'login' | 'signup'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setMessage(''); setBusy(true);
    try {
      const requested = new URLSearchParams(window.location.search).get('next');
      const destination = requested && requested.startsWith('/') && !requested.startsWith('//') && !requested.includes('\\') ? requested : '/now';
      await api(`auth/${mode}`, {email,password,name});
      window.dispatchEvent(new Event('trackline:session'));
      window.location.assign(destination);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : t('auth.error'));
    } finally { setBusy(false); }
  }

  const titles = locale === 'en' ? ['Registration', 'Sign in'] : locale === 'kk' ? ['Тіркелу', 'Кіру'] : ['Регистрация', 'Вход'];
  return <main className="track-auth">
    <section className="track-auth-art"><TrackWordmark dark /><p>{locale==='en'?'Your search team, on one map.':locale==='kk'?'Іздеу тобы — бір картада.':'Поисковая команда — на одной карте.'}</p></section>
    <section className="track-auth-panel"><div className="track-auth-card">
      <div className="track-auth-tabs" role="group" aria-label={titles.join(' / ')}>{(['signup','login'] as const).map((value,index)=><button key={value} type="button" aria-pressed={mode===value} onClick={()=>{setMode(value);setMessage('')}}>{titles[index]}</button>)}</div>
      <h1>{mode==='signup'?titles[0]:titles[1]}</h1>
      <form className="track-auth-form" onSubmit={submit}>
        {mode==='signup'&&<label htmlFor="auth-name">{t('auth.name')}<input id="auth-name" autoComplete="name" value={name} onChange={e=>setName(e.target.value)} required minLength={2} placeholder={t('auth.name.placeholder')}/></label>}
        <label htmlFor="auth-email">{t('auth.email')}<input id="auth-email" type="email" autoComplete="email" value={email} onChange={e=>setEmail(e.target.value)} required placeholder="name@example.com"/></label>
        <label htmlFor="auth-password">{t('auth.password')}<input id="auth-password" type="password" autoComplete={mode==='signup'?'new-password':'current-password'} value={password} onChange={e=>setPassword(e.target.value)} required minLength={8} placeholder="••••••••"/></label>
        {message&&<div className="track-auth-message" role="status">{message}</div>}
        <button className="track-primary track-auth-submit" disabled={busy}>{busy?t('auth.wait'):mode==='signup'?t('auth.create'):t('auth.login')}</button>
      </form>
      <Link className="track-guest-link" href="/now">{locale==='en'?'Continue without signing in':locale==='kk'?'Кірусіз жалғастыру':'Продолжить без входа'}</Link>
    </div></section>
  </main>;
}
