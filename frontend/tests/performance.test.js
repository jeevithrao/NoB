import test from 'node:test'
import assert from 'node:assert/strict'
import {fetchCataloguePages} from '../src/catalogue-pages.js'
import {createApi} from '../src/api.js'
test('catalogue loads stable bounded pages without per-detail requests',async()=>{
  const calls=[]
  const items=await fetchCataloguePages(async({limit,offset})=>{calls.push({limit,offset});return Array.from({length:offset===0?2:1},(_,i)=>({id:String(i+offset)}))},{pageSize:2})
  assert.deepEqual(calls,[{limit:2,offset:0},{limit:2,offset:2}])
  assert.deepEqual(items.map(x=>x.id),['0','1','2'])
  await assert.rejects(fetchCataloguePages(async()=>[{id:'same'}],{pageSize:1}),/changed/)
})
test('API timeout aborts and never automatically retries an ambiguous mutation',async()=>{
  let calls=0,signal
  const api=createApi({baseUrl:'http://localhost:8000',timeoutMs:10,fetchImpl:async(_,options)=>{calls++;signal=options.signal;return new Promise(()=>{})}})
  await assert.rejects(api.sessions.complete('session'),e=>e.network&&e instanceof TypeError)
  assert.equal(calls,1)
  assert.equal(signal.aborted,true)
})
