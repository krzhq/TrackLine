import { SharedLostLocation } from '@/components/lost/lost-session';
import type { Metadata } from 'next';

export const metadata:Metadata={title:'Временная геопозиция · Trackline',robots:{index:false,follow:false}};

export default async function SharedLostPage({params}:{params:Promise<{token:string}>}){
  const {token}=await params;
  return <SharedLostLocation token={token}/>;
}
