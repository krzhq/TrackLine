import type { Metadata } from 'next';
import { PublicSearchContent } from '@/components/public-search-content';
import { createClient } from '@/lib/supabase/server';

type PublicSearch={public_code:string;status:'active'|'found';public_area:string;started_at:string;volunteer_count:number};
async function loadPublicSearch(code:string):Promise<PublicSearch|null>{try{const client=await createClient();const {data}=await client.from('public_searches').select('public_code,status,public_area,started_at,volunteer_count').eq('public_code',code).maybeSingle();return data as PublicSearch|null}catch{return null}}

export async function generateMetadata({params}:{params:Promise<{code:string}>}):Promise<Metadata>{
  const {code}=await params;const search=await loadPublicSearch(code);const area=search?.public_area?.trim();const title=search?`Поиск${area?` · ${area}`:''} | Trackline`:'Публичная сводка поиска | Trackline';
  return {title,description:'Публичная сводка поиска Trackline. Точные координаты и личные сведения доступны только допущенной команде.',openGraph:{title,description:'Статус и обобщённый район поиска. Без имени, фотографий и точных координат.',type:'website',url:`/public/${encodeURIComponent(code)}`},twitter:{card:'summary',title,description:'Публичная сводка поиска Trackline без точных координат.'}};
}

export default async function PublicSearchPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;const search=await loadPublicSearch(code);
  return <PublicSearchContent search={search}/>;
}
