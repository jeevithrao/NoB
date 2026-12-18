import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeDownload,pickDownload,scopedAudioKey,commitDownload,stageDownload} from '../src/download-store.js'
const raw={tour_id:'tour',content_version:2,route:{type:'LineString',coordinates:[[77.6,12.9],[77.61,12.91]]},stops:[{id:'s1',name:'Market',lat:12.9,lng:77.6,audio_url:'https://nob.example/a.mp3?sig=old'}]}
const fresh=()=>normalizeDownload('tour',raw)
const old=()=>({...fresh(),contentVersion:1,sessionId:null})
function memory(initial){let v=JSON.stringify(initial);return{getItem:()=>v,setItem:(_,value)=>{v=value}}}
test('valid package preserves version, route, ordered stop ids and coordinates',()=>{const p=fresh();assert.equal(p.contentVersion,2);assert.deepEqual(p.route,raw.route);assert.deepEqual(p.stops[0].coords,[12.9,77.6]);assert.equal(p.sessionId,null)})
test('invalid packages are rejected, missing or malformed route falls back',()=>{for(const body of [{...raw,tour_id:'other'},{...raw,content_version:0},{...raw,stops:[]},{...raw,stops:[raw.stops[0],raw.stops[0]]},{...raw,stops:[{...raw.stops[0],lat:91}]}])assert.throws(()=>normalizeDownload('tour',body));assert.equal(normalizeDownload('tour',{...raw,route:null}).route,null);assert.equal(normalizeDownload('tour',{...raw,route:{type:'Point',coordinates:[0,0]}}).route,null)})
test('unstarted downloads update; active and legacy downloads remain protected',()=>{const p=fresh(),a=old();assert.equal(pickDownload(p,a,null,'tour'),p);for(const active of [{...a,sessionId:'session'},{...a,stops_visited:1},{...a,contentVersion:undefined,sessionId:'legacy'}])assert.equal(pickDownload(p,active,null,'tour'),active);assert.equal(pickDownload(p,a,{tourId:'tour'},'tour'),a);assert.equal(pickDownload(null,a,null,'tour'),a);assert.throws(()=>pickDownload(null,null,null,'tour'))})
test('same version preserves session and progress while renewing signed URLs',()=>{const p=fresh(),a={...p,sessionId:'session',stops_visited:2};assert.deepEqual(pickDownload(p,a,null,'tour'),a)})
test('audio cache scope includes walker, tour and version but not signed query',()=>{const a=raw.stops[0].audio_url,key=scopedAudioKey(a,'u','tour',2);assert.equal(key,scopedAudioKey(a.replace('old','new'),'u','tour',2));assert.notEqual(key,scopedAudioKey(a,'u','tour',1));assert.notEqual(key,scopedAudioKey(a,'other','tour',2));assert.notEqual(key,scopedAudioKey(a,'u','other',2));assert.equal(scopedAudioKey(a,null,null,null),'https://nob.example/a.mp3');assert.throws(()=>scopedAudioKey(a,null,'tour',2))})
test('interrupted download leaves the previous record unchanged',async()=>{const s=memory(old()),before=s.getItem('k');await assert.rejects(stageDownload(fresh(),{prepare:async()=>{throw Error('network')},commit:p=>commitDownload(s,'k',p)}));assert.equal(s.getItem('k'),before)})
test('quota or cancellation preserves previous package and releases prepared audio',async()=>{const s=memory(old()),before=s.getItem('k');let releases=0;for(const mode of ['quota','cancel'])await assert.rejects(stageDownload(fresh(),{prepare:async()=>({s1:'blob:test'}),commit:p=>commitDownload({getItem:s.getItem,setItem:()=>{throw Error('quota')}},'k',p),isCurrent:()=>mode!=='cancel',release:()=>releases++}));assert.equal(releases,2);assert.equal(s.getItem('k'),before)})
test('successful download swaps once after preparation',async()=>{const s=memory(old()),before=s.getItem('k');let prepared=false;const result=await stageDownload(fresh(),{prepare:async()=>{assert.equal(s.getItem('k'),before);prepared=true;return{s1:'blob:test'}},commit:p=>{assert.equal(prepared,true);return commitDownload(s,'k',p)}});assert.equal(result.saved.contentVersion,2);assert.equal(JSON.parse(s.getItem('k')).contentVersion,2)})
test('existing started session cannot be replaced by a newer version or another session',()=>{const a={...old(),sessionId:'session',stops_visited:1},s=memory(a),before=s.getItem('k');assert.throws(()=>commitDownload(s,'k',fresh()));assert.throws(()=>commitDownload(s,'k',a,{id:'different'}));assert.equal(s.getItem('k'),before);const saved=commitDownload(s,'k',a,{id:'session',stops_visited:2});assert.equal(saved.stops_visited,2)})

test('session authorization preserves absent, null and pinned states across refresh and save',()=>{
  for(const version of [undefined,null,2]){
    const original={...fresh(),sessionId:'session',stops_visited:1,...(version===undefined?{}:{sessionVersion:version})}
    const storage=memory(original)
    const refreshed=pickDownload(fresh(),original,null,'tour')
    const saved=commitDownload(storage,'k',refreshed,{id:'session',stops_visited:2})
    for(const state of [refreshed,saved,JSON.parse(storage.getItem('k'))]){
      assert.equal(Object.hasOwn(state,'sessionVersion'),version!==undefined)
      assert.equal(state.sessionVersion,version)
    }
    assert.equal(saved.stops_visited,2)
  }
})
