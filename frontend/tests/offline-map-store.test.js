import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verifyMapBlob,downloadOfflineMap,getOfflineMap,removeOfflineMap} from '../src/offline-map-store.js'

function fixture(revision='v1',marker=0){
 const b=new Uint8Array(130),v=new DataView(b.buffer)
 b.set(new TextEncoder().encode('PMTiles'));b[7]=3;b[99]=1;b[100]=0;b[101]=15
 for(const [i,n] of [[8,127],[16,1],[24,128],[32,1],[40,129],[48,0],[56,129],[64,1]])v.setBigUint64(i,BigInt(n),true)
 const bounds=[77.54,12.91,77.64,13.04]
 bounds.forEach((x,i)=>v.setInt32(102+4*i,Math.round(x*1e7),true))
 b[129]=marker
 const sha256=createHash('sha256').update(b).digest('hex')
 const manifest={schema:1,region:'bengaluru',revision,format:'pmtiles-v3-mvt',layerSchema:'protomaps-v4',bounds,minZoom:0,maxZoom:15,bytes:b.length,sha256,path:'/maps/bengaluru/'+revision+'/'+sha256+'.pmtiles',attribution:'© OpenStreetMap contributors',license:'ODbL-1.0',sourceDate:'2026-12-10'}
 return {manifest,blob:new Blob([b])}
}
function memory(initial=null){
 let state={generation:initial?'old':null,release:initial}
 return {read:async()=>state,replace:async(expected,release,signal)=>{if(signal?.aborted)throw signal.reason;if(expected!==state.generation)throw Error('stale');state={generation:String(Math.random()),release}}}
}
const fetchFor=f=>async path=>path.endsWith('manifest.json')?new Response(JSON.stringify(f.manifest)):new Response(f.blob)
test('header, digest, coverage and local source',async()=>{
 const f=fixture(),r=await verifyMapBlob(f.manifest,f.blob)
 assert.equal(r.manifest.sha256,f.manifest.sha256)
 const map=await getOfflineMap({repository:memory(f),points:[[12.95,77.59]]})
 assert.equal((await map.source.getBytes(0,127)).data.byteLength,127)
 assert.equal(await getOfflineMap({repository:memory(f),points:[[13.2,77.59]]}),null)
})
test('rejects wrong hash, wrong coverage, raster, truncated and oversized section',async()=>{
 const f=fixture(),bytes=new Uint8Array(await f.blob.arrayBuffer())
 const alter=(offset,value)=>{const b=bytes.slice();b[offset]=value;return new Blob([b])}
 await assert.rejects(verifyMapBlob(f.manifest,alter(129,99)),/checksum/)
 await assert.rejects(verifyMapBlob({...f.manifest,bounds:[77.54,12.91,77.65,13.04]},f.blob),/coverage/)
 await assert.rejects(verifyMapBlob(f.manifest,alter(99,2)),/PMTiles/)
 await assert.rejects(verifyMapBlob(f.manifest,f.blob.slice(0,129)),/incomplete/)
 await assert.rejects(verifyMapBlob(f.manifest,alter(64,255)),/section/)
})
test('successful update atomically replaces old release, reuse avoids archive request',async()=>{
 const old=fixture(),next=fixture('v2',2),repository=memory(old)
 const phases=[]
 await downloadOfflineMap({repository,fetchImpl:fetchFor(next),onProgress:p=>phases.push(p.phase)})
 assert.equal((await repository.read()).release.manifest.revision,'v2')
 assert.equal(phases.at(-1),'ready')
 let calls=0
 await downloadOfflineMap({repository,fetchImpl:async path=>{calls++;assert.ok(path.endsWith('manifest.json'));return new Response(JSON.stringify(next.manifest))}})
 assert.equal(calls,1)
})
test('network, checksum, oversized response, invalid manifest and quota preserve previous map',async()=>{
 const old=fixture(),next=fixture('v2',2),repository=memory(old)
 for(const fetchImpl of [
   async path=>{if(path.endsWith('manifest.json'))return new Response(JSON.stringify(next.manifest));throw new TypeError('offline')},
   fetchFor({...next,blob:old.blob}),
   fetchFor({...next,blob:new Blob([next.blob,new Uint8Array(1)])}),
   fetchFor({...next,manifest:{...next.manifest,path:'https://outside.example/map'}}),
 ]){await assert.rejects(downloadOfflineMap({repository,fetchImpl}));assert.equal((await repository.read()).release,old)}
 await assert.rejects(downloadOfflineMap({repository:{...repository,replace:async()=>{throw Error('quota')}},fetchImpl:fetchFor(next)}))
 assert.equal((await repository.read()).release,old)
})
test('cancellation and concurrent removal never activate an incomplete or stale map',async()=>{
 const old=fixture(),next=fixture('v2',2),repository=memory(old),ctl=new AbortController()
 await assert.rejects(downloadOfflineMap({repository,fetchImpl:fetchFor(next),signal:ctl.signal,onProgress:p=>{if(p.phase==='verify')ctl.abort()}}))
 assert.equal((await repository.read()).release,old)
 await assert.rejects(downloadOfflineMap({repository,fetchImpl:async path=>{if(!path.endsWith('manifest.json'))await removeOfflineMap({repository});return fetchFor(next)(path)}}))
 assert.equal(await getOfflineMap({repository}),null)
})

test('a changed release is rejected before fetching archive bytes',async()=>{
 const old=fixture(),next=fixture('v2',2),repository=memory(old)
 const calls=[]
 await assert.rejects(downloadOfflineMap({repository,expectedManifest:old.manifest,fetchImpl:async path=>{calls.push(path);return fetchFor(next)(path)}}),/release changed/)
 assert.equal(calls.length,1)
 assert.equal((await repository.read()).release,old)
})
