import { LostSession } from '@/components/lost/lost-session';
import type { Metadata } from 'next';

export const metadata:Metadata={title:'Я потерялся · Trackline',robots:{index:false,follow:false}};

export default async function LostPage({searchParams}:{searchParams:Promise<{lat?:string;lng?:string}>}){
  const query=await searchParams;const lat=Number(query.lat),lng=Number(query.lng);const initialCoordinates=Number.isFinite(lat)&&lat>=-90&&lat<=90&&Number.isFinite(lng)&&lng>=-180&&lng<=180?{lat,lng}:null;
  return <LostSession initialCoordinates={initialCoordinates}/>;
}
