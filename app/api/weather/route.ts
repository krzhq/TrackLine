import { NextRequest, NextResponse } from 'next/server';

export async function GET(request:NextRequest){
  const lat=Number(request.nextUrl.searchParams.get('lat'));
  const lng=Number(request.nextUrl.searchParams.get('lng'));
  if(!Number.isFinite(lat)||!Number.isFinite(lng)||lat < -90||lat>90||lng < -180||lng>180){
    return NextResponse.json({error:'Укажи корректные координаты'}, {status:400});
  }
  // Round the missing-person location to roughly kilometre precision before an
  // optional weather request leaves the application server.
  const roundedLat=Number(lat.toFixed(2)),roundedLng=Number(lng.toFixed(2));
  const url=new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude',String(roundedLat));url.searchParams.set('longitude',String(roundedLng));
  url.searchParams.set('current','precipitation,wind_speed_10m');url.searchParams.set('timezone','auto');
  try{
    const response=await fetch(url,{next:{revalidate:900}});
    if(!response.ok)throw new Error('Weather provider unavailable');
    const payload=await response.json() as {current?:{time?:string;precipitation?:number;wind_speed_10m?:number}};
    if(!payload.current||typeof payload.current.precipitation!=='number'||typeof payload.current.wind_speed_10m!=='number')throw new Error('Weather data is incomplete');
    return NextResponse.json({time:payload.current.time||null,precipitation_mm:payload.current.precipitation,wind_kmh:payload.current.wind_speed_10m,source:'Open-Meteo'});
  }catch{
    return NextResponse.json({error:'Погода сейчас недоступна. Коэффициент погоды не применён.'},{status:503});
  }
}
