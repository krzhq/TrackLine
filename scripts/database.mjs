import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createPostgresDatabase } from '../lib/local/postgres-db.ts';
import { createAsyncStore } from '../lib/local/postgres-store.ts';

if(existsSync('.env.local'))process.loadEnvFile('.env.local');
const command=process.argv[2]||'check';
let database;
try {
  if(!process.env.DATABASE_URL)throw new Error('Set DATABASE_URL to the PostgreSQL connection URI from Supabase Connect.');
  database=createPostgresDatabase(process.env.DATABASE_URL,{migrate:command==='init'||command==='import'});
  if(command==='check') {
    const result=await database.get('SELECT 1 AS connected');
    if(result?.connected!==1)throw new Error('Database check failed.');
    console.log('Supabase PostgreSQL connection: OK');
  } else if(command==='init') {
    const hash=process.env.TRACKLINE_COORDINATOR_PASSWORD_HASH;
    await createAsyncStore(database,hash?{email:'poisk@gmail.com',name:'Артём Иванов Иванович',hash}:undefined);
    console.log('Trackline database schema initialized.');
  } else if(command==='import') {
    const path=resolve(process.env.TRACKLINE_DATA_DIR||'.data','trackline.sqlite');
    if(!existsSync(path))throw new Error('Local SQLite database not found; nothing to import.');
    const source=new DatabaseSync(path,{readOnly:true});
    try {
      await database.initialize();
      const counts={};
      await database.transaction(async()=>{
        const ids=new Map();
        const users=source.prepare('SELECT * FROM users').all();
        for(const row of users) {
          await database.run('INSERT INTO users(id,email,name,password_hash,role) VALUES(?,?,?,?,?) ON CONFLICT DO NOTHING',row.id,row.email,row.name,row.password_hash,row.role);
          const target=await database.get('SELECT id FROM users WHERE email=?',row.email);
          if(!target)throw new Error('User ID conflict; import rolled back.');
          ids.set(row.id,target.id);
        }
        counts.users=users.length;
        const tables=['searches','members','media','annotations','messages','notifications','sessions'];
        const userFields=new Set(['user_id','author_id','creator_id']);
        for(const table of tables) {
          const rows=source.prepare(`SELECT * FROM ${table}`).all();
          counts[table]=rows.length;
          for(const row of rows) {
            const keys=Object.keys(row);
            const values=keys.map(key=>userFields.has(key)?ids.get(row[key])||row[key]:row[key]);
            await database.run(`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map(()=>'?').join(',')}) ON CONFLICT DO NOTHING`,...values);
          }
        }
      });
      console.log('Import completed. Existing cloud records were preserved. Counts:',counts);
    } finally { source.close(); }
  } else throw new Error('Use check, init or import.');
} catch(error) {
  console.error('Database operation failed:',error.code||error.name,String(error.message).replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[connection URI hidden]'));
  process.exitCode=1;
} finally { if(database)await database.close(); }
