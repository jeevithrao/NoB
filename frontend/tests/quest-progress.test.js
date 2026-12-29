import test from 'node:test'
import assert from 'node:assert/strict'
import {validateQuestState,questAttemptBody,stampSegments} from '../src/quest-progress.js'
import {createApi} from '../src/api.js'
const q={id:'q1',stop_id:'s1',kind:'quiz',prompt:'Which tree?',hint:null,choices:['Neem','Banyan'],outcome:null,stop_visited:true,completion_supported:true}
const p={total:1,completed:0,skipped:0,revealed_quest_ids:[],stamp_unlocked:false}
const state={session_id:'session',content_version:3,locked:false,quests:[q],progress:p}
const validate=x=>validateQuestState(x,'session',3,['s1'])
test('stamp progress is checked against exactly the pinned session and outcomes',()=>{
  assert.deepEqual(validate(state).progress,p)
  assert.throws(()=>validate({...state,content_version:4}),/verified/)
  assert.throws(()=>validate({...state,session_id:'other'}),/verified/)
  assert.throws(()=>validate({...state,quests:[{...q,stop_id:'other'}]}),/verified/)
  assert.throws(()=>validate({...state,quests:[{...q,correct_option_index:1}]}),/verified/)
  assert.throws(()=>validate({...state,progress:{...p,stamp_unlocked:true}}),/verified/)
  assert.throws(()=>validate({...state,progress:{...p,completed:1,revealed_quest_ids:['q1']}}),/verified/)
  const complete={...state,quests:[{...q,outcome:'completed'}],progress:{...p,completed:1,revealed_quest_ids:['q1'],stamp_unlocked:true}}
  assert.equal(validate(complete).progress.stamp_unlocked,true)
  assert.equal(validate({...state,quests:[],progress:{...p,total:0}}).progress.stamp_unlocked,false)
})
test('attempt bodies carry only the pinned version and allowed answer',()=>{
  assert.deepEqual(questAttemptBody(q,3,'complete',1),{content_version:3,action:'complete',choice_index:1})
  assert.throws(()=>questAttemptBody({...q,stop_visited:false},3,'skip'))
  assert.throws(()=>questAttemptBody({...q,stop_visited:false},3,'complete',1))
  assert.throws(()=>questAttemptBody(q,3,'complete',2))
  assert.throws(()=>questAttemptBody({...q,outcome:'completed'},3,'skip'))
  assert.throws(()=>questAttemptBody({...q,kind:'photo',completion_supported:false},3,'complete'))
  assert.deepEqual(questAttemptBody({...q,kind:'reflection',choices:[]},3,'complete'),{content_version:3,action:'complete',acknowledged:true})
})
test('segments tile the whole mark exactly for every supported number of pieces',()=>{
  assert.deepEqual(stampSegments(1),[[0,0,0,0]])
  for(let n=1;n<=100;n++){
    const pieces=stampSegments(n)
    assert.equal(pieces.length,n)
    const area=pieces.reduce((sum,[t,r,b,l])=>sum+(100-t-b)*(100-l-r),0)
    assert.ok(Math.abs(area-10000)<1e-7)
  }
})
test('quest client passes auth, cache policy, pinned version and abort signal',async()=>{
  const values=new Map([['nob.access','fixture-token']]),calls=[]
  const api=createApi({baseUrl:'http://localhost:8000',storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},fetchImpl:async(url,opt)=>{
    calls.push({url,opt})
    return new Response('{}',{headers:{'content-type':'application/json'}})
  }})
  const signal=new AbortController().signal
  await api.sessions.quests('session',signal)
  await api.sessions.attemptQuest('session','q1',questAttemptBody(q,3,'complete',1),signal)
  assert.equal(calls[0].url,'http://localhost:8000/sessions/session/quests')
  assert.equal(calls[1].url,'http://localhost:8000/sessions/session/quests/q1/attempt')
  for(const {opt} of calls){assert.equal(opt.headers.Authorization,'Bearer fixture-token');assert.equal(opt.cache,'no-store');assert.equal(opt.signal,signal)}
  assert.deepEqual(JSON.parse(calls[1].opt.body),{content_version:3,action:'complete',choice_index:1})
})
test('historical quest requires safe pinned reference metadata and a private photo upload',()=>{
  const ref={image_id:'reference',title:'Market archive',era:'c. 1920',credit:'Fixture',source_url:'https://example.test/archive',rights:'cc0',rights_note:'Resized fixture'}
  const historical={...q,kind:'historical_photo',choices:[],historical_reference:ref}
  assert.deepEqual(validate({...state,quests:[historical]}).quests[0].historical_reference,ref)
  assert.throws(()=>validate({...state,quests:[{...historical,historical_reference:null}]}),/verified/)
  assert.throws(()=>validate({...state,quests:[{...historical,historical_reference:{...ref,source_url:'javascript:alert(1)'}}]}),/verified/)
  assert.throws(()=>validate({...state,quests:[{...q,historical_reference:ref}]}),/verified/)
  assert.throws(()=>questAttemptBody(historical,3,'complete'),/verified/)
  const completed={...historical,outcome:'completed',photo_saved:true}
  assert.equal(validate({...state,quests:[completed],progress:{...p,completed:1,revealed_quest_ids:['q1'],stamp_unlocked:true}}).quests[0].photo_saved,true)
})

test('locked quest prompts are absent while stamp totals remain verifiable',()=>{
  const hidden={...state,quests:[],pieces:[{id:'q1',outcome:null}],unlocked_stop_ids:[]}
  assert.equal(validate(hidden).progress.total,1)
  assert.deepEqual(validate(hidden).quests,[])
  assert.throws(()=>validate({...hidden,pieces:[]}),/verified/)
  assert.deepEqual(validate({...hidden,quests:[q],unlocked_stop_ids:['s1']}).unlocked_stop_ids,['s1'])
})

test('party endpoints use caller authentication and never grant tour access',async()=>{
  const values=new Map([['nob.access','fixture-token']]),calls=[]
  const api=createApi({baseUrl:'http://localhost:8000',storage:{getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},fetchImpl:async(url,opt)=>{
    calls.push({url,opt})
    return new Response('null',{headers:{'content-type':'application/json'}})
  }})
  await api.sessions.party('session')
  await api.sessions.createParty('session')
  await api.sessions.joinParty('session','ABCDEF123456')
  assert.deepEqual(calls.map(c=>c.url),['http://localhost:8000/sessions/session/party','http://localhost:8000/sessions/session/party','http://localhost:8000/sessions/session/party/join'])
  assert.deepEqual(JSON.parse(calls[2].opt.body),{code:'ABCDEF123456'})
  assert.ok(calls.every(c=>c.opt.headers.Authorization==='Bearer fixture-token'&&c.opt.cache==='no-store'))
})
