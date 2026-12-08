import { NextRequest, NextResponse } from 'next/server';

export async function GET(request:NextRequest) {
  const query=request.nextUrl.searchParams.get('q')?.trim();
  if(!query || query.length<3 || query.length>200)return NextResponse.json({error:'Укажите город и район.'},{status:400});
  const key=process.env.DGIS_API_KEY||process.env['2GIS_API_KEY'];
  if(!key)return NextResponse.json({error:'Поиск адреса недоступен. Поставьте точку на карте.'},{status:503});
  try {
    const url=new URL('https://catalog.api.2gis.com/3.0/items/geocode');
    url.searchParams.set('q',query);url.searchParams.set('fields','items.point');url.searchParams.set('key',key);
    const response=await fetch(url,{signal:AbortSignal.timeout(8000)});
    const data=await response.json();
    const items=(data.result?.items||[]).filter((item:{point?:unknown})=>item.point).slice(0,5).map((item:{id:string;full_name?:string;name:string;point:{lon:number;lat:number}})=>({id:item.id,name:item.full_name||item.name,point:[item.point.lon,item.point.lat]}));
    if(!response.ok || !items.length)return NextResponse.json({error:'Адрес не найден. Уточните его или поставьте точку на карте.'},{status:404});
    return NextResponse.json({items});
  } catch { return NextResponse.json({error:'Не удалось найти адрес. Можно поставить точку на карте.'},{status:502}); }
}
