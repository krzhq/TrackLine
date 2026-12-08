import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { createAsyncStore } from '../lib/local/postgres-store.ts';
import { passwordHash, AppError } from '../lib/local/credentials.ts';

async function setup(){
  const sqlite=new DatabaseSync(':memory:');
  const schema=readFileSync(new URL('../supabase/cloud/001_trackline.sql',import.meta.url),'utf8').split('\n').filter(line=>!/^\s*(CREATE SCHEMA|REVOKE|ALTER TABLE)/.test(line)).join('\n').replaceAll('trackline_app.','').replaceAll('BYTEA','BLOB');
  let depth=0;
  const db={
    async initialize(){sqlite.exec(schema)},async close(){sqlite.close()},
    async get(sql,...values){return sqlite.prepare(sql).get(...values)},
    async all(sql,...values){return sqlite.prepare(sql).all(...values)},
    async run(sql,...values){sqlite.prepare(sql).run(...values)},
    async transaction(action){if(depth)return action();sqlite.exec('BEGIN IMMEDIATE');depth++;try{const result=await action();sqlite.exec('COMMIT');return result}catch(error){sqlite.exec('ROLLBACK');throw error}finally{depth--}},
  };
  const store=await createAsyncStore(db,{email:'admin@example.test',name:'Admin',hash:passwordHash('test-password')});
  const admin=await store.login({email:'admin@example.test',password:'test-password'});
  const owner=await store.register({email:'owner@example.test',name:'Owner',password:'test-password'});
  const member=await store.register({email:'member@example.test',name:'Member',password:'test-password'});
  const draft={name:'Async search',age:21,lastSeen:'2026-01-01T12:00:00Z',area:'Almaty',point:[76.9,43.2],description:'Description',clothing:'Coat',features:[]};
  return {store,admin,owner,member,draft};
}
test('asynchronous backend preserves moderation, notifications and the three-search limit',async()=>{
  const {store,admin,owner,member,draft}=await setup();
  try{
    const id=await store.create(owner,draft);
    assert.equal((await store.list(member)).length,0);
    await assert.rejects(()=>store.review(id,owner,true,''),error=>error instanceof AppError&&error.status===403);
    await store.review(id,admin,true,'Approved');
    assert.equal((await store.notifications(member))[0].searchId,id);
    await store.join(id,member);
    assert.equal((await store.detail(id,owner)).members.length,2);
    const second=await store.create(owner,draft);await store.create(owner,draft);
    await assert.rejects(()=>store.create(owner,draft),error=>error.status===409);
    await store.finish(second,owner);await store.create(owner,draft);
    const token=await store.session(owner);assert.equal((await store.authenticate(token)).id,owner.id);
    await store.logout(token);assert.equal(await store.authenticate(token),null);
    assert.equal(await store.health(),true);
  }finally{await store.close()}
});
test('asynchronous backend keeps maps, attachments and private messages isolated',async()=>{
  const {store,admin,owner,member,draft}=await setup();
  try{
    const id=await store.create(owner,draft);await store.review(id,admin,true,'');await store.join(id,member);
    await store.message(id,owner,{body:'Private',channel:'private'});
    assert.ok((await store.detail(id,member)).messages.every(message=>message.channel!=='private'));
    await assert.rejects(()=>store.message(id,member,{body:'Forbidden',channel:'private'}),error=>error.status===403);
    const mediaId=await store.upload(id,owner,'private','image/png',new Uint8Array([1,2,3]));
    await assert.rejects(()=>store.media(mediaId,member),error=>error.status===403);
    const note=await store.annotate(id,member,{geometry:{type:'Point',coordinates:[76.91,43.21]},note:'Checked'});
    await store.message(id,member,{body:'Comment',annotationId:note});
    const second=await store.create(owner,draft);
    assert.equal((await store.detail(second,owner)).annotations.length,0);
    await assert.rejects(()=>store.message(second,owner,{body:'Wrong map',annotationId:note}),error=>error.status===404);
    assert.equal((await store.list(member)).find(search=>search.id===id).isMember,true);
  }finally{await store.close()}
});
