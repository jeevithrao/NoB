import test from 'node:test'
import assert from 'node:assert/strict'
import {readOutbox,appendOutbox,drainOutbox,checkSession} from '../src/walk-outbox.js'
const identity={tourId:'t',sessionId:'s',contentVersion:1}
const session={id:'s',tour_id:'t',content_version:1,completed:false,stops_visited:1}
const ev=id=>({id,stopId:'a',type:'arrived',at:'2026-01-01T00:00:00Z'})
const mem=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)}}
const drain=(storage,opts={})=>drainOutbox({storage,owner:'u',isCurrent:()=>true,send:async(_,b)=>({accepted:b.length,duplicate:0,session}),...opts})
test('outbox isolates accounts, deduplicates ids and refuses different walks or versions',()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1'),ev('1')]);appendOutbox(s,'v',identity,[ev('2')]);assert.equal(readOutbox(s,'u').events.length,1);assert.equal(readOutbox(s,'v').events[0].id,'2');for(const id of [{...identity,tourId:'other'},{...identity,sessionId:'other'},{...identity,contentVersion:2}])assert.throws(()=>appendOutbox(s,'u',id,[ev('3')]))})
test('events appended during request are not discarded',async()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1')]);let sent=[];await drain(s,{send:async(_,b)=>{sent.push(...b.map(e=>e.id));if(b[0].id==='1')appendOutbox(s,'u',identity,[ev('2')]);return{accepted:b.length,duplicate:0,session}}});assert.deepEqual(sent,['1','2']);assert.equal(readOutbox(s,'u'),null)})
test('network and incomplete acknowledgements retain original event ids',async()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1')]);for(const send of [async()=>{throw new TypeError('offline')},async()=>({accepted:0,duplicate:0,session}),async()=>({accepted:1,duplicate:0,session:{...session,content_version:2}})]){await assert.rejects(drain(s,{send}));assert.equal(readOutbox(s,'u').events[0].id,'1')}await drain(s,{send:async()=>({accepted:0,duplicate:1,session})});assert.equal(readOutbox(s,'u'),null)})
test('account switch after server response does not clear old queue',async()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1')]);let current=true;await assert.rejects(drain(s,{isCurrent:()=>current,send:async()=>{current=false;return{accepted:1,duplicate:0,session}}}));assert.equal(readOutbox(s,'u').events.length,1)})
test('completion stays durable until summary confirmed and is idempotently retried',async()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1')],true);assert.throws(()=>appendOutbox(s,'u',identity,[ev('2')]));const complete=async()=>({...session,completed:true});await assert.rejects(drain(s,{complete,summary:async()=>{throw new TypeError('offline')}}));assert.equal(readOutbox(s,'u').events.length,0);assert.equal(readOutbox(s,'u').completed,true);const result=await drain(s,{complete,summary:async()=>({session_id:'s',tour_id:'t',completed:true})});assert.equal(result.completed,true);assert.equal(readOutbox(s,'u'),null)})
test('legacy record migrates without relabelling and another account remains isolated',()=>{const s=mem();s.setItem('nob.pending',JSON.stringify({userId:'u',tourId:'t',sessionId:'s',events:[ev('old')],completed:false}));appendOutbox(s,'v',identity,[ev('new')]);assert.ok(s.getItem('nob.pending'));appendOutbox(s,'u',{...identity,contentVersion:null},[]);assert.equal(s.getItem('nob.pending'),null);assert.equal(readOutbox(s,'u').contentVersion,null);assert.equal(readOutbox(s,'u').events[0].id,'old')})
test('storage failure never acknowledges a saved event',()=>{const s=mem();appendOutbox(s,'u',identity,[ev('1')]);assert.throws(()=>appendOutbox({...s,setItem:()=>{throw Error('quota')}},'u',identity,[ev('2')]));assert.equal(readOutbox(s,'u').events.length,1)})
test('batch size limited to 200',async()=>{const s=mem();appendOutbox(s,'u',identity,Array.from({length:401},(_,i)=>ev(String(i))));let sizes=[];await drain(s,{send:async(_,b)=>{sizes.push(b.length);return{accepted:b.length,duplicate:0,session}}});assert.deepEqual(sizes,[200,200,1])})
test('session identity must match version and tour',()=>{assert.equal(checkSession(session,identity),session);for(const x of [{...session,content_version:null},{...session,tour_id:'other'},{...session,id:'other'},{...session,completed:true}])assert.throws(()=>checkSession(x,identity))})
import {appendQuestAttempt} from '../src/walk-outbox.js'
const attemptBody={content_version:1,action:'complete',choice_index:1}
test('offline attempts drain after arrivals but before walk completion, with no local award',async()=>{
  const s=mem();appendOutbox(s,'u',identity,[ev('arrival')]);appendQuestAttempt(s,'u',identity,'q',attemptBody,'attempt')
  assert.throws(()=>appendQuestAttempt(s,'u',identity,'q',attemptBody,'second'))
  appendOutbox(s,'u',identity,[],true)
  const order=[]
  await drain(s,{send:async(_,batch)=>{order.push('arrive');return{accepted:batch.length,duplicate:0,session}},attempt:async(sid,qid,body)=>{order.push('attempt');assert.equal(sid,'s');assert.equal(qid,'q');assert.deepEqual(body,attemptBody);return {quest_id:'q',outcome:'incorrect'}},complete:async()=>{order.push('finish');return {...session,completed:true}},summary:async()=>({session_id:'s',tour_id:'t',completed:true})})
  assert.deepEqual(order,['arrive','attempt','finish'])
  assert.equal(readOutbox(s,'u'),null)
})
test('lost quest response and wrong version retain original attempt and never finalize',async()=>{
  const s=mem();appendQuestAttempt(s,'u',identity,'q',attemptBody,'attempt')
  assert.throws(()=>appendQuestAttempt(s,'u',{...identity,contentVersion:2},'q2',{...attemptBody,content_version:2},'attempt2'))
  appendOutbox(s,'u',identity,[],true)
  await assert.rejects(drain(s,{attempt:async()=>{throw new TypeError('offline')},complete:async()=>assert.fail('must not finish')}))
  assert.equal(readOutbox(s,'u').questAttempts[0].id,'attempt')
  assert.equal(readOutbox(s,'u').completed,true)
  await assert.rejects(drain(s,{attempt:async()=>({quest_id:'different',outcome:'completed'}),complete:async()=>assert.fail('must not finish')}))
  assert.equal(readOutbox(s,'u').questAttempts.length,1)
})
