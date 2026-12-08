import { getStore as getSQLiteStore } from './store.ts';
import { createAsyncStore } from './postgres-store.ts';
import { createPostgresDatabase } from './postgres-db.ts';

type CloudStore=Awaited<ReturnType<typeof createAsyncStore>>;
const shared=globalThis as typeof globalThis & {tracklineCloud?:Promise<CloudStore>;tracklineCloudKey?:string};
export async function getApplicationStore() {
  const connection=process.env.DATABASE_URL;
  if(!connection){
    if(process.env.RENDER||process.env.VERCEL)throw new Error('DATABASE_URL is required on the hosted backend.');
    return getSQLiteStore();
  }
  if(!shared.tracklineCloud||shared.tracklineCloudKey!==connection+'|public-v1'){
    const previous=shared.tracklineCloud;
    shared.tracklineCloudKey=connection+'|public-v1';
    const database=createPostgresDatabase(connection);
    const hash=process.env.TRACKLINE_COORDINATOR_PASSWORD_HASH;
    const pending=createAsyncStore(database,hash?{email:'poisk@gmail.com',name:'Артём Иванов Иванович',hash}:undefined);
    shared.tracklineCloud=pending;
    pending.catch(()=>{if(shared.tracklineCloud===pending)shared.tracklineCloud=undefined;void database.close()});
    if(previous)void previous.then(store=>store.close()).catch(()=>undefined);
  }
  return shared.tracklineCloud!;
}
