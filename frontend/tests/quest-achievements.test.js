import test from 'node:test'
import assert from 'node:assert/strict'
import {validateAchievementPage,validateArchivedStamp} from '../src/quest-achievements.js'
import {createApi} from '../src/api.js'

const partial={quests:[{id:'a'},{id:'b'}],progress:{total:2,completed:1,skipped:1,revealed_quest_ids:['b'],stamp_unlocked:false}}
const row={session_id:'s1',tour_id:'t1',tour_name:'Historic route',completed_at:'2026-12-25T12:00:00Z',neighbourhood_name:'Malleshwaram',neighbourhood_slug:'malleshwaram',distance_km:1.2,duration_min:45,quest_stamp:partial}
test('archive retains ordered partial pieces, rejects false full rewards',()=>{
  assert.deepEqual(validateArchivedStamp(partial),partial)
  assert.throws(()=>validateArchivedStamp({...partial,progress:{...partial.progress,stamp_unlocked:true}}),/verified/)
  assert.throws(()=>validateArchivedStamp({...partial,progress:{...partial.progress,revealed_quest_ids:['x']}}),/verified/)
  assert.throws(()=>validateArchivedStamp({...partial,quests:[{id:'a'},{id:'a'}]}),/verified/)
  assert.throws(()=>validateArchivedStamp({...partial,progress:{...partial.progress,completed:2,skipped:1,revealed_quest_ids:['b','a']}}),/verified/)
  assert.deepEqual(validateAchievementPage({items:[row],next_cursor:'s1'},1),{items:[row],next_cursor:'s1'})
  assert.throws(()=>validateAchievementPage({items:[row],next_cursor:'unknown'},1),/verified/)
  assert.throws(()=>validateAchievementPage({items:[row,row],next_cursor:null},2),/verified/)
  assert.throws(()=>validateAchievementPage({items:[row],next_cursor:null},1,'s1'),/verified/)
})
test('passport achievement page requests are authenticated and uncached',async()=>{
  const store=new Map([['nob.access','test-token']]),calls=[]
  const api=createApi({storage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},fetchImpl:async(url,opt)=>{
    calls.push({url,opt});return new Response(JSON.stringify({items:[],next_cursor:null}),{headers:{'content-type':'application/json'}})
  }})
  const signal=new AbortController().signal
  await api.me.questAchievements({limit:12,cursor:'s1',signal})
  assert.match(calls[0].url,/\/me\/quest-achievements\?limit=12&cursor=s1$/)
  assert.equal(calls[0].opt.headers.Authorization,'Bearer test-token')
  assert.equal(calls[0].opt.cache,'no-store')
  assert.equal(calls[0].opt.signal,signal)
})
