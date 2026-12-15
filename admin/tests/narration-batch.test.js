import test from 'node:test'
import assert from 'node:assert/strict'
import { narrationFiles, narrationPlan, uploadNarrationBatch } from '../src/editor.js'
const T='00000000-0000-0000-0000-000000000001',A='00000000-0000-0000-0000-000000000002',B='00000000-0000-0000-0000-000000000003',C='00000000-0000-0000-0000-000000000004'
const mp3=name=>new File(['synthetic bytes'],name,{type:'audio/mpeg'})
const draft=()=>({id:T,is_published:false,draft_editable:true,content_version:7,stops:[
  {id:A,name:'First stop',audio_filename:null},{id:B,name:'Second stop',audio_filename:'old.mp3'},{id:C,name:'Archived stop',archived_at:'2026-12-01'}]})
const rows=()=>[{file:mp3('2.mp3'),stopId:B},{file:mp3('1.mp3'),stopId:A}]
test('all 13 recordings are accepted as unassigned local files',()=>{
  const files=Array.from({length:13},(_,i)=>mp3('stop-'+(i+1)+'.mp3'))
  const selected=narrationFiles(files,13)
  assert.equal(selected.length,13)
  assert.ok(selected.every(r=>r.stopId===''))
})
test('invalid empty, oversize, non-MP3, duplicates and excess files rejected before mutation',()=>{
  for(const files of [[],[new File([],'empty.mp3')],[mp3('x.txt')],[mp3('A.mp3'),mp3('a.MP3')],[new File([new Uint8Array(25*1024*1024+1)],'big.mp3')],Array.from({length:21},(_,i)=>mp3(i+'.mp3'))]){
    assert.throws(()=>narrationFiles(files,200))
  }
  assert.throws(()=>narrationFiles([mp3('a.mp3'),mp3('b.mp3')],1))
})
test('stop assignments are explicit, unique, and archived or published content excluded',()=>{
  const t=draft(), p=narrationPlan(t,rows())
  assert.deepEqual(p.map(r=>[r.stopId,r.replace]),[[B,true],[A,false]])
  for(const bad of [[{file:mp3('a.mp3'),stopId:''}],[{file:mp3('a.mp3'),stopId:C}],[{file:mp3('a.mp3'),stopId:A},{file:mp3('b.mp3'),stopId:A}]]){
    assert.throws(()=>narrationPlan(t,bad))
  }
  for(const t2 of [{...t,is_published:true},{...t,draft_editable:false},{...t,archived_at:'now'}])assert.throws(()=>narrationPlan(t2,rows()))
})
function fixture({failAt=0,skipVersion=false,mismatch=false,stale=false}={}) {
  let t=draft(), calls=[],updates=[],current=true
  return {initial:structuredClone(t),calls,updates,get latest(){return t},cancel:()=>{current=false}, options:{
    upload:async(tid,sid,v,file)=>{
      calls.push({tid,sid,v,file:file.name})
      if(calls.length===failAt)throw Error('Network response lost')
      assert.equal(v,t.content_version)
      const s=t.stops.find(x=>x.id===sid)
      s.audio_filename='stored-'+v+'.mp3';t.content_version+=skipVersion?2:1
      if(stale)current=false
      return {...s}
    },
    refresh:async()=>{const result=structuredClone(t);if(mismatch)result.stops.find(s=>s.id===B).audio_filename='other.mp3';return result},
    isCurrent:()=>current,onUpdate:update=>updates.push({...update,tour:structuredClone(update.tour)})
  }}
}
test('uploads in the assigned file order, exact versions and attachment confirmations',async()=>{
  const f=fixture(), result=await uploadNarrationBatch(f.initial,rows(),f.options)
  assert.deepEqual(f.calls.map(r=>[r.sid,r.v,r.file]),[[B,7,'2.mp3'],[A,8,'1.mp3']])
  assert.equal(result.confirmed,2); assert.equal(result.tour.content_version,9)
  assert.deepEqual(f.updates.map(u=>[u.index,u.status,u.confirmed]),[[0,'uploading',0],[0,'saved',1],[1,'uploading',1],[1,'saved',2]])
})
test('second request failure preserves the first and does not retry',async()=>{
  const f=fixture({failAt:2})
  await assert.rejects(uploadNarrationBatch(f.initial,rows(),f.options),e=>e.confirmed===1&&/response lost/.test(e.message))
  assert.equal(f.calls.length,2);assert.equal(f.latest.stops[1].audio_filename,'stored-7.mp3')
  assert.equal(f.latest.stops[0].audio_filename,null)
  assert.deepEqual(f.updates.map(u=>u.status),['uploading','saved','uploading','unconfirmed'])
})
test('concurrent version advance or different attachment blocks all later uploads',async()=>{
  for(const options of [{skipVersion:true},{mismatch:true}]){
    const f=fixture(options)
    await assert.rejects(uploadNarrationBatch(f.initial,rows(),f.options),e=>e.confirmed===0)
    assert.equal(f.calls.length,1);assert.equal(f.updates.at(-1).status,'unconfirmed')
  }
})
test('editor or login change stops the batch after the in-flight request',async()=>{
  const f=fixture({stale:true})
  await assert.rejects(uploadNarrationBatch(f.initial,rows(),f.options),/session or editor changed/)
  assert.equal(f.calls.length,1)
  assert.deepEqual(f.updates.map(r=>r.status),['uploading'])
  const g=fixture();g.cancel()
  await assert.rejects(uploadNarrationBatch(g.initial,rows(),g.options))
  assert.equal(g.calls.length,0)
})
