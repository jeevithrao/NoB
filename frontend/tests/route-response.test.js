import test from 'node:test'
import assert from 'node:assert/strict'
import { readWalkingEstimate, requestWalkingEstimate } from '../src/route-response.js'
const points=[[12.94,77.57],[12.941,77.571]]
const response=()=>({code:'Ok',routes:[{distance:200,geometry:{type:'LineString',coordinates:[[77.57,12.94],[77.5701,12.9409],[77.571,12.941]]}}]})
test('valid response preserves geometry bends, axis order and distance',()=>{
  assert.deepEqual(readWalkingEstimate(response(),points),{line:[[12.94,77.57],[12.9409,77.5701],[12.941,77.571]],distance:200})
})
test('fails closed on missing, malformed, degenerate and far snapped response',()=>{
  for (const change of [r=>r.code='NoRoute',r=>r.routes=[],r=>r.routes[0].distance=-1,r=>r.routes[0].distance=Infinity,r=>r.routes[0].geometry.type='Point',r=>r.routes[0].geometry.coordinates=[[77,12],[78,13]],r=>r.routes[0].geometry.coordinates=[[77.57,12.94],[77.57,12.94]],r=>r.routes[0].geometry.coordinates[1]=[181,0],r=>r.routes[0].geometry.coordinates[1]=['77',12]]) {
    const payload=response();change(payload);assert.equal(readWalkingEstimate(payload,points),null)
  }
})
test('no configured provider, invalid coordinates or cancelled lookup sends no GPS request',async()=>{
  const fetcher=()=>assert.fail('unexpected fetch');const controller=new AbortController();controller.abort()
  assert.equal(await requestWalkingEstimate(points,{fetcher}),null)
  assert.equal(await requestWalkingEstimate([[999,2],[1,2]],{router:'https://example.test',fetcher}),null)
  assert.equal(await requestWalkingEstimate(points,{router:'https://example.test',fetcher,signal:controller.signal}),null)
})
test('request uses explicit provider, no persistent cache and cancellation discards late response',async()=>{
  const router='https://example.test/foot/',ctl=new AbortController();let options,url
  const fetcher=async(u,o)=>{url=u;options=o;return {ok:true,json:async()=>response()}}
  assert.ok(await requestWalkingEstimate(points,{router,fetcher}))
  assert.match(url,/example\.test\/foot\/77\.57,12\.94;77\.571,12\.941/)
  assert.equal(options.cache,'no-store');assert.equal(options.referrerPolicy,'no-referrer')
  let complete;const pending=requestWalkingEstimate(points,{router,signal:ctl.signal,fetcher:(u,o)=>{options=o;return new Promise(resolve=>{complete=resolve})}})
  ctl.abort();assert.equal(options.signal.aborted,true);complete({ok:true,json:async()=>response()});assert.equal(await pending,null)
  assert.equal(await requestWalkingEstimate(points,{router,fetcher:async()=>{throw Error('offline')}}),null)
})
