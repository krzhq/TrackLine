import { cookies } from 'next/headers';
import { getApplicationStore } from './provider.ts';
import type { LocalUser } from './types';

export async function getServerUser():Promise<LocalUser|null> {
  const jar=await cookies();
  const token=jar.get('trackline_session')?.value;
  if(!token)return null;
  if(process.env.BACKEND_URL){
    const response=await fetch(new URL('/api/local/session',process.env.BACKEND_URL),{headers:{cookie:`trackline_session=${encodeURIComponent(token)}`},cache:'no-store',signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error('Backend session check failed.');
    return (await response.json()).user;
  }
  return (await getApplicationStore()).authenticate(token);
}
