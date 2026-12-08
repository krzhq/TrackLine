import { NextResponse } from 'next/server';
import { getApplicationStore } from '@/lib/local/provider';

export const dynamic='force-dynamic';
export async function GET(){
  try{const store=await getApplicationStore();if(!await store.health())throw new Error('Database unavailable');return NextResponse.json({status:'ok',database:process.env.DATABASE_URL?'postgresql':'sqlite'},{headers:{'Cache-Control':'no-store'}})}
  catch{return NextResponse.json({status:'unavailable'},{status:503})}
}
