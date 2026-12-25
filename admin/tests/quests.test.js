import test from 'node:test'
import assert from 'node:assert/strict'
import {questForm,validateQuestDraft} from '../src/editor.js'
import {createAdminApi} from '../src/api.js'
const id='00000000-0000-4000-8000-000000000001', sid='00000000-0000-4000-8000-000000000002', qid='00000000-0000-4000-8000-000000000003'
const stops=[{id:sid,name:'Checkpoint',order_index:1}]
const quiz={id:qid,stop_id:sid,kind:'quiz',prompt:'Choose a tree',hint:'Look up',choices:['Neem','Banyan'],correct_option_index:1}
test('quest form preserves quiz answer and validates ordered draft',()=>{
  const row=questForm(quiz)
  assert.equal(row.correctNumber,'2')
  assert.deepEqual(validateQuestDraft([row],stops),[quiz])
  assert.throws(()=>validateQuestDraft([row,row],stops),/duplicate/)
  assert.throws(()=>validateQuestDraft([row],[]),/active checkpoint/)
  assert.throws(()=>validateQuestDraft([{...row,choicesText:'Tree\ntree'}],stops),/distinct/)
  assert.throws(()=>validateQuestDraft([{...row,correctNumber:'3'}],stops),/correct option/)
  assert.deepEqual(validateQuestDraft([{...row,kind:'observation'}],stops),[{...quiz,kind:'observation',choices:[],correct_option_index:null}])
})
test('admin quest save requires authenticated version and verifies exact ordered response',async()=>{
  const calls=[]
  let bad=false
  const response=data=>new Response(JSON.stringify(data),{status:200,headers:{'content-type':'application/json'}})
  const api=createAdminApi({base:'http://localhost:8000',deviceId:'fixture',fetcher:async(url,opt)=>{
    const p=new URL(url);calls.push({p,opt})
    if(p.pathname==='/auth/admin/login')return response({access_token:'fixture-admin',user:{email:'admin@example.test',role:'admin'}})
    if(p.pathname==='/admin/tours')return response([])
    return response({tour_id:id,content_version:opt.method==='PUT'?bad?2:3:2,draft_editable:true,stops,quests:[quiz]})
  }})
  await assert.rejects(api.getQuests(id),/Sign in first/)
  await api.login('admin@example.test','password')
  assert.equal((await api.getQuests(id)).content_version,2)
  assert.equal((await api.replaceQuests(id,2,[quiz])).content_version,3)
  assert.equal(calls.at(-1).p.searchParams.get('draft_version'),'2')
  assert.equal(calls.at(-1).opt.headers.Authorization,'Bearer fixture-admin')
  assert.deepEqual(JSON.parse(calls.at(-1).opt.body),{quests:[quiz]})
  bad=true
  await assert.rejects(api.replaceQuests(id,2,[quiz]),/could not be confirmed/)
})
