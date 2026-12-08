import { timingSafeEqual } from 'node:crypto';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

export const runtime='nodejs';
type TelegramUpdate={message?:{chat:{id:number;type:string};text?:string;location?:{latitude:number;longitude:number}}};

async function telegram(method:string,body:Record<string,unknown>){
  const token=process.env.TELEGRAM_BOT_TOKEN;if(!token)throw new Error('Telegram bot is not configured');
  const response=await fetch(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  const result=await response.json() as {ok:boolean;description?:string};if(!response.ok||!result.ok)throw new Error(result.description||'Telegram request failed');
}
function serviceClient(){const url=process.env.NEXT_PUBLIC_SUPABASE_URL,key=process.env.SUPABASE_SERVICE_ROLE_KEY;if(!url||!key)throw new Error('Telegram server database is not configured');return createSupabaseClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}})}
function sameSecret(expected:string,received:string|null){if(!received)return false;const left=Buffer.from(expected),right=Buffer.from(received);return left.length===right.length&&timingSafeEqual(left,right)}

export async function POST(request:NextRequest){
  const expected=process.env.TELEGRAM_WEBHOOK_SECRET;if(!expected||!sameSecret(expected,request.headers.get('x-telegram-bot-api-secret-token')))return NextResponse.json({error:'Unauthorized'},{status:401});
  if(!process.env.TELEGRAM_BOT_TOKEN||!process.env.SUPABASE_SERVICE_ROLE_KEY)return NextResponse.json({error:'Telegram server configuration is missing'},{status:503});
  let update:TelegramUpdate;try{update=await request.json() as TelegramUpdate}catch{return NextResponse.json({ok:true})}
  const message=update.message;if(!message||message.chat.type!=='private')return NextResponse.json({ok:true});
  const chatId=message.chat.id;const db=serviceClient();
  try{
    if(message.location){const {error}=await db.rpc('telegram_set_location',{p_chat_id:chatId,p_lat:message.location.latitude,p_lng:message.location.longitude});if(error)throw error;await telegram('sendMessage',{chat_id:chatId,text:'Геопозиция сохранена. Ты подписан(а) на уведомления о новых поисках в выбранном радиусе.\n\nИзменить радиус: /radius 5\nОтключить подписку: /stop',reply_markup:{remove_keyboard:true}});return NextResponse.json({ok:true})}
    const text=(message.text||'').trim();const command=text.match(/^\/(start|radius|stop)(?:@\w+)?(?:\s+([\d.,]+))?/i);if(!command)return NextResponse.json({ok:true});
    const action=command[1].toLowerCase();
    if(action==='start'){
      await telegram('sendMessage',{chat_id:chatId,text:'Чтобы подписаться на новые поиски, отправь свою геопозицию кнопкой ниже. Бот сохранит точку и пришлёт только публичный район и ссылку на поиск. По умолчанию радиус 5 км.\n\nНастройка радиуса: /radius 10\nОтключение: /stop',reply_markup:{keyboard:[[{text:'Отправить мою геопозицию',request_location:true}]],resize_keyboard:true,one_time_keyboard:true}});
    }else if(action==='radius'){
      if(!command[2]){await telegram('sendMessage',{chat_id:chatId,text:'Укажи радиус в километрах от 1 до 100, например: /radius 10'});return NextResponse.json({ok:true})}
      const radius=Number(command[2].replace(',','.'));if(!Number.isFinite(radius)||radius<1||radius>100){await telegram('sendMessage',{chat_id:chatId,text:'Радиус должен быть числом от 1 до 100 км. Пример: /radius 10'});return NextResponse.json({ok:true})}
      const {error}=await db.rpc('telegram_set_radius',{p_chat_id:chatId,p_radius:radius});if(error)throw error;await telegram('sendMessage',{chat_id:chatId,text:`Радиус уведомлений: ${radius} км. Если ещё не отправлял(а) геопозицию, нажми /start и отправь её.`});
    }else{
      const {error}=await db.rpc('telegram_stop',{p_chat_id:chatId});if(error)throw error;await telegram('sendMessage',{chat_id:chatId,text:'Подписка остановлена, сохранённая геопозиция удалена.' ,reply_markup:{remove_keyboard:true}});
    }
    return NextResponse.json({ok:true});
  }catch{return NextResponse.json({ok:false},{status:200})}
}
