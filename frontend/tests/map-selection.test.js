import test from 'node:test'
import assert from 'node:assert/strict'
import { mapView, resolveSavedMap } from '../src/map-selection.js'
const deferred = () => { let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject} }
test('pending lookup/import never permits online tile initialization', async () => {
  const request={}, lookup=deferred(), renderer=deferred(), ctl=new AbortController();let selection=null
  const work=resolveSavedMap({points:[[12.9,77.6]],signal:ctl.signal,lookup:()=>lookup.promise,loadRenderer:()=>renderer.promise,onResult:r=>selection={...r,request}})
  assert.equal(mapView(selection,request,true,true).allowOnlineTiles,false)
  lookup.resolve({blob:'local'});await Promise.resolve()
  assert.equal(mapView(selection,request,true,true).status,'Checking saved map…')
  renderer.resolve({createOfflineRenderer:()=>{}});await work
  assert.equal(mapView(selection,request,true,true).allowOnlineTiles,false)
  assert.ok(mapView(selection,request,true,false).selected)
  assert.equal(mapView(selection,{},true,true).allowOnlineTiles,false)
})
test('settled miss and graphics failure allow configured online map only when online', async () => {
  const request={},ctl=new AbortController();let selection
  await resolveSavedMap({points:[],signal:ctl.signal,lookup:async()=>null,loadRenderer:()=>assert.fail(),onResult:r=>selection={...r,request}})
  assert.equal(mapView(selection,request,true,true).allowOnlineTiles,true)
  assert.equal(mapView(selection,request,true,false).allowOnlineTiles,false)
  assert.equal(mapView({request,phase:'fallback',status:'Map graphics unavailable · route only'},request,true,true).allowOnlineTiles,true)
  assert.equal(mapView(null,request,false,false).allowOnlineTiles,false)
  assert.equal(mapView(null,request,false,true).allowOnlineTiles,true)
})
test('aborted or obsolete requests do not overwrite a newer walk', async () => {
  const lookup=deferred(),ctl=new AbortController();let count=0
  const work=resolveSavedMap({points:[],signal:ctl.signal,lookup:()=>lookup.promise,loadRenderer:()=>assert.fail(),onResult:()=>count++})
  ctl.abort();lookup.resolve({});await work;assert.equal(count,0)
  const renderer=deferred(),ctl2=new AbortController();const next=resolveSavedMap({points:[],signal:ctl2.signal,lookup:async()=>({}),loadRenderer:()=>renderer.promise,onResult:()=>count++})
  await Promise.resolve();ctl2.abort();renderer.reject(new Error('cancel'));await next;assert.equal(count,0)
})
test('lookup and lazy-renderer errors settle to an honest route-only fallback', async () => {
  for(const lookup of [async()=>{throw Error('db')},async()=>({})]){
    const ctl=new AbortController();let result
    await resolveSavedMap({points:[],signal:ctl.signal,lookup,loadRenderer:async()=>{throw Error('module')},onResult:r=>result=r})
    assert.equal(result.phase,'fallback');assert.equal(result.status,'Saved map unavailable · route only')
  }
})
