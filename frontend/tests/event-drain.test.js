import test from 'node:test'
import assert from 'node:assert/strict'
import {createEventDrainer} from '../../shared/event-drain.ts'

test('single flight retains events appended during requests and splits batches',async()=>{
  let queued=Array.from({length:201},(_,i)=>({client_event_id:String(i)})),calls=[]
  let release
  const drain=createEventDrainer(()=>queued,async batch=>{
    calls.push(batch.length)
    if(calls.length===1)await new Promise(resolve=>{release=resolve})
    return {accepted:batch.length,duplicate:0}
  },ids=>{queued=queued.filter(e=>!ids.includes(e.client_event_id))})
  const first=drain()
  await Promise.resolve()
  assert.equal(drain(),first)
  queued.push({client_event_id:'new'})
  release()
  await first
  assert.deepEqual(calls,[200,2])
  assert.deepEqual(queued,[])
})
test('network failure and incomplete acknowledgement retain events for retry',async()=>{
  let queued=[{client_event_id:'a'}],attempt=0
  const drain=createEventDrainer(()=>queued,async()=>{
    attempt++
    if(attempt===1)throw Error('offline')
    if(attempt===2)return {accepted:0,duplicate:0}
    return {accepted:0,duplicate:1}
  },ids=>{queued=queued.filter(e=>!ids.includes(e.client_event_id))})
  await assert.rejects(drain(),/offline/)
  await assert.rejects(drain(),/confirm/)
  assert.equal(queued.length,1)
  await drain()
  assert.deepEqual(queued,[])
})
