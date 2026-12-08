'use client';

import { useEffect, useState } from 'react';
import type { LocalUser } from './types';

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response=await fetch(`/api/local/${path}`,{method:body===undefined?'GET':'POST',headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
  const result=await response.json();
  if (!response.ok) throw new Error(result.error || 'Не удалось выполнить действие.');
  return result as T;
}
export async function uploadPhoto(searchId:string,channel:string,file:File):Promise<string> {
  const form=new FormData();form.set('searchId',searchId);form.set('channel',channel);form.set('photo',file);
  const response=await fetch('/api/local/upload',{method:'POST',body:form});
  const result=await response.json();if(!response.ok)throw new Error(result.error);return result.mediaId;
}
export function useAccount() {
  const [user,setUser]=useState<LocalUser|null>(null);
  const [loading,setLoading]=useState(true);
  useEffect(()=>{
    let alive=true;
    const load=()=>{void api<{user:LocalUser|null}>('session').then(result=>{if(alive)setUser(result.user)}).catch(()=>{if(alive)setUser(null)}).finally(()=>{if(alive)setLoading(false)})};
    load();window.addEventListener('trackline:session',load);
    return()=>{alive=false;window.removeEventListener('trackline:session',load)};
  },[]);
  return {user,loading};
}
