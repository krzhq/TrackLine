import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore, passwordHash, AppError } from '../lib/local/store.ts';

function setup() {
  const store = createStore(':memory:', { email: 'coordinator@example.test', name: 'Coordinator', hash: passwordHash('test-password') });
  const admin = store.login({ email: 'coordinator@example.test', password: 'test-password' });
  const register = name => store.register({ email: `${name}@example.test`, name, password: 'test-password' });
  const owner = register('Owner'), member = register('Member'), outsider = register('Outsider');
  const draft = { name: 'Test search', age: 20, lastSeen: '2026-01-01T10:00:00Z', clothing: 'Coat', description: 'Description', features: [], area: 'Almaty', point: [76.9,43.2] };
  return { store, admin, owner, member, outsider, draft };
}
const status = code => error => error instanceof AppError && error.status === code;

test('accounts never self-promote; password verification and session invalidation work', () => {
  const { store, owner } = setup();
  try {
    assert.equal(owner.role,'user');
    assert.throws(()=>store.register({email:owner.email,name:'Duplicate',password:'test-password',role:'coordinator'}),status(409));
    assert.throws(()=>store.login({email:owner.email,password:'wrong-password'}),status(401));
    const token=store.session(owner);
    assert.equal(store.authenticate(token).id,owner.id);
    store.logout(token);assert.equal(store.authenticate(token),null);
  } finally { store.close(); }
});
test('only coordinator approves; pending requests are hidden and approval notifies all users', () => {
  const { store,admin,owner,member,draft } = setup();
  try {
    const id=store.create(owner,draft);
    assert.equal(store.detail(id,owner).search.status,'pending');
    assert.equal(store.list(member).length,0);
    assert.throws(()=>store.review(id,owner,true,''),status(403));
    assert.throws(()=>store.join(id,member),status(400));
    store.review(id,admin,true,'Approved');
    assert.equal(store.list(member).length,1);
    assert.equal(store.notifications(member)[0].searchId,id);
    assert.throws(()=>store.review(id,admin,false,''),status(409));
    store.join(id,member);store.join(id,member);
    assert.equal(store.detail(id,owner).members.length,2);
  } finally { store.close(); }
});
test('three simultaneous pending/active searches are enforced on creating and joining', () => {
  const { store,admin,owner,member,draft } = setup();
  try {
    const ids=[0,1,2].map(()=>store.create(owner,draft));
    assert.throws(()=>store.create(owner,draft),status(409));
    const extra=store.create(member,draft);store.review(extra,admin,true,'');
    assert.throws(()=>store.join(extra,owner),status(409));
    store.finish(ids[0],owner);store.join(extra,owner);
    assert.throws(()=>store.create(owner,draft),status(409));
    store.leave(extra,owner);store.create(owner,draft);
    store.review(ids[1],admin,false,'Rejected');store.create(owner,draft);
  } finally { store.close(); }
});
test('maps, annotations, comments and private media stay isolated between searches and roles', () => {
  const { store,admin,owner,member,outsider,draft } = setup();
  try {
    const first=store.create(owner,draft), second=store.create(owner,draft);
    store.review(first,admin,true,'');store.join(first,member);
    store.message(first,owner,{body:'Private message',channel:'private'});
    assert.ok(store.detail(first,member).messages.every(m=>m.channel!=='private'));
    assert.throws(()=>store.message(first,member,{body:'Intrusion',channel:'private'}),status(403));
    const mediaId=store.upload(first,owner,'private','image/png',new Uint8Array([1,2,3]));
    assert.throws(()=>store.media(mediaId,member),status(403));
    assert.throws(()=>store.message(first,owner,{body:'Leak',channel:'group',mediaId}),status(400));
    const annotation=store.annotate(first,member,{geometry:{type:'Point',coordinates:[76.91,43.21]},kind:'point',note:'Checked here'});
    store.message(first,member,{body:'Comment',annotationId:annotation});
    assert.equal(store.detail(second,owner).annotations.length,0);
    assert.ok(!store.detail(second,owner).messages.some(m=>m.body==='Comment'));
    assert.throws(()=>store.message(second,owner,{body:'Wrong map',annotationId:annotation}),status(404));
    const restricted=store.detail(first,outsider);
    assert.equal(restricted.canAccess,false);assert.equal(restricted.messages.length,0);assert.equal(restricted.annotations.length,0);assert.equal(restricted.search.point,null);
    store.finish(first,owner);
    assert.throws(()=>store.message(first,member,{body:'Too late'}),status(400));
    assert.throws(()=>store.annotate(first,member,{geometry:{type:'Point',coordinates:[76.9,43.2]}}),status(400));
  } finally { store.close(); }
});
test('invalid ages, locations and polygon geometry cannot enter the database', () => {
  const {store,admin,owner,draft}=setup();
  try {
    assert.throws(()=>store.create(owner,{...draft,age:-1}),status(400));
    assert.throws(()=>store.create(owner,{...draft,area:'',point:[1000,1000]}),status(400));
    const id=store.create(owner,draft);store.review(id,admin,true,'');
    assert.throws(()=>store.annotate(id,owner,{geometry:{type:'Polygon',coordinates:[[[1,1],[2,2],[3,1],[4,4]]]},kind:'covered'}),status(400));
  } finally {store.close();}
});
