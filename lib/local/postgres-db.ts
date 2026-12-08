import pg from 'pg';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Row } from './credentials.ts';

export type AsyncDatabase = {
  initialize():Promise<void>; close():Promise<void>;
  get(sql:string,...values:unknown[]):Promise<Row|undefined>;
  all(sql:string,...values:unknown[]):Promise<Row[]>;
  run(sql:string,...values:unknown[]):Promise<void>;
  transaction<T>(action:()=>Promise<T>):Promise<T>;
};
export function createPostgresDatabase(connectionString:string,options:{migrate?:boolean}={}):AsyncDatabase {
  const url=new URL(connectionString);
  if(!['postgres:','postgresql:'].includes(url.protocol))throw new Error('DATABASE_URL must be a PostgreSQL connection URI, not a project HTTPS URL.');
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  const sslMode=url.searchParams.get('sslmode');
  const ca=process.env.DATABASE_SSL_CA?.replace(/\\n/g,'\n')||(/\.supabase\.(co|com)$/.test(url.hostname)?readFileSync(join(process.cwd(),'supabase/cloud/prod-ca-2021.crt'),'utf8'):undefined);
  url.searchParams.delete('sslmode');url.searchParams.delete('sslrootcert');
  const pool=new pg.Pool({
    connectionString:url.toString(),max:5,connectionTimeoutMillis:10000,idleTimeoutMillis:30000,
    ssl:local&&sslMode!=='require'&&sslMode!=='verify-full'?false:{rejectUnauthorized:true,...(ca?{ca}:{})},
  });
  pool.on('error',()=>console.error('Database pool connection interrupted.'));
  const context=new AsyncLocalStorage<pg.PoolClient>();
  function sql(text:string){
    let index=0;
    return text.replace(/\?/g,()=>`$${++index}`).replace(/\b(FROM|JOIN|INTO|UPDATE|REFERENCES)\s+(users|sessions|searches|members|media|annotations|messages|notifications)\b/gi,'$1 public.$2');
  }
  async function query(text:string,values:unknown[]=[]){return (context.getStore()||pool).query(sql(text),values.map(value=>value instanceof Uint8Array?Buffer.from(value):value))}
  const database:AsyncDatabase={
    async initialize(){
      if(options.migrate){
        const schema=await readFile(join(process.cwd(),'supabase/cloud/001_trackline.sql'),'utf8');
        await database.transaction(async()=>{await context.getStore()!.query(schema)});
        return;
      }
      const result=await query("SELECT count(*)::int AS count FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('users','sessions','searches','members','media','annotations','messages','notifications')");
      if(result.rows[0].count!==8)throw new Error('Run supabase/trackline-public.sql in Supabase SQL Editor first.');
    },
    async close(){await pool.end()},
    async get(text,...values){return (await query(text,values)).rows[0]},
    async all(text,...values){return (await query(text,values)).rows},
    async run(text,...values){await query(text,values)},
    async transaction(action){
      if(context.getStore())return action();
      const client=await pool.connect();
      try{
        await client.query('BEGIN');
        // Serialize application writes across all backend processes, including the three-search limit.
        await client.query('SELECT pg_advisory_xact_lock(81743021)');
        const result=await context.run(client,action);await client.query('COMMIT');return result;
      }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
    },
  };
  return database;
}
