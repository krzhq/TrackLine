import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';

export const runtime='nodejs';
function serviceClient(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw new Error('Database credentials are missing');return createSupabaseClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})}

export async function POST(request:NextRequest){
  const token=process.env.TELEGRAM_BOT_TOKEN;if(!token||!process.env.SUPABASE_SERVICE_ROLE_KEY)return NextResponse.json({sent:0,configured:false});
  try{
    const userClient=await createClient();const {data:{user}}=await userClient.auth.getUser();if(!user)return NextResponse.json({error:'Нужно войти в аккаунт'},{status:401});
    const body=await request.json() as {search_id?:string};if(!body.search_id)return NextResponse.json({error:'Не указан поиск'},{status:400});
    const {data:payload,error}=await userClient.rpc('claim_search_telegram_broadcast',{p_search_id:body.search_id});if(error)throw error;
    const info=payload as {public_code:string;public_area:string;lat:number;lng:number};
    const admin=serviceClient();const {data:recipients,error:recipientError}=await admin.rpc('telegram_recipients_for_search',{p_lat:info.lat,p_lng:info.lng});if(recipientError)throw recipientError;
    let sent=0;const publicArea=(info.public_area||'районе рядом').slice(0,100);const url=`${request.nextUrl.origin}/public/${encodeURIComponent(info.public_code)}`;
    for(const recipient of (recipients||[]) as {chat_id:number|string;radius_km:number|string}[]){
      try{const response=await fetch(`https://api.telegram.org/bot${token}/sendMessage`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:recipient.chat_id,text:`Нужны волонтёры в радиусе ${recipient.radius_km} км. Новый поиск: ${publicArea}.\nПубличная сводка: ${url}`}),cache:'no-store'});const result=await response.json() as {ok:boolean};if(response.ok&&result.ok)sent++}catch{/* One delivery failure must not prevent other subscribers from being notified. */}
    }
    return NextResponse.json({sent,configured:true});
  }catch(error){return NextResponse.json({error:error instanceof Error?error.message:'Рассылку не удалось отправить'},{status:400})}
}
