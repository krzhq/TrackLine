'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, useAccount } from '@/lib/local/client';

export function LocalProfile() {
  const {user,loading}=useAccount();const router=useRouter();
  const [name,setName]=useState('');const [message,setMessage]=useState('');const [busy,setBusy]=useState(false);
  useEffect(()=>{if(user)setName(user.name)},[user?.name]);
  async function save(event:FormEvent){event.preventDefault();setBusy(true);try{await api('profile',{name});window.dispatchEvent(new Event('trackline:session'));setMessage('Изменения сохранены.')}catch(error){setMessage((error as Error).message)}finally{setBusy(false)}}
  if(loading)return <main className="tl-page"><p>Загрузка…</p></main>;
  if(!user)return <main className="tl-page tl-narrow"><h1>Профиль</h1><p className="tl-muted">Войдите, чтобы сохранять поиски и общаться с командой.</p><Link className="track-primary" href="/auth">Войти или зарегистрироваться</Link></main>;
  return <main className="tl-page tl-narrow"><div className="tl-page-title"><div><span className="tl-overline">{user.role==='coordinator'?'Главный координатор · Администратор':'Участник'}</span><h1>Профиль</h1></div></div><section className="tl-card"><form className="tl-form" onSubmit={save}><label>ФИО<input value={name} onChange={e=>setName(e.target.value)} required minLength={2} maxLength={100}/></label><label>Email<input value={user.email} disabled/></label><button className="track-primary" disabled={busy}>{busy?'Сохранение…':'Сохранить'}</button>{message&&<p role="status" className="tl-feedback">{message}</p>}</form></section><div className="tl-profile-actions"><Link href="/now">Мои поиски</Link><button onClick={async()=>{await api('logout',{});window.dispatchEvent(new Event('trackline:session'));router.push('/')}}>Выйти</button></div></main>;
}
