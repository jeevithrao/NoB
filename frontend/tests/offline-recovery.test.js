import test from 'node:test'
import assert from 'node:assert/strict'
import { loginBinding, rememberResume, readResume, forgetResume } from '../src/offline-recovery.js'
import { createApi } from '../src/api.js'

const now = 1700000000000
const jwt = claims => 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature'
const store = () => {
  const m = new Map()
  return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,String(v)),removeItem:k=>m.delete(k)}
}
function login(s, owner='walker-1', sid='login-1', device='web-device', exp=now/1000+600) {
  s.setItem('nob.access',jwt({sub:owner,sid,type:'access',role:'user',exp:now/1000-1}))
  s.setItem('nob.refresh',jwt({sub:owner,sid,type:'refresh',exp}))
  s.setItem('nob.device',device)
}
const walk = {id:'walk-1',t:'Basavanagudi',distance:'2 km',duration:'45 min',description:'not copied'}
const pkg = {sessionId:'session-1',sessionVersion:3,contentVersion:3,stops_visited:1,
  stops:[{id:'stop-1',n:'First',coords:[12.9,77.5],audioUrl:'/media/audio.mp3?sig=example'}]}
const key='nob.pkg.walker-1.walk-1'
function fixture() {
  const s=store();login(s);s.setItem(key,JSON.stringify(pkg))
  assert.equal(rememberResume(s,'walker-1',walk,pkg,now),true)
  return s
}
test('expired access token with valid matching refresh can recover an existing session locally',()=>{
  const s=fixture(), r=readResume(s,now)
  assert.deepEqual(r.walk,{id:walk.id,t:walk.t,distance:walk.distance,duration:walk.duration})
  assert.equal(r.sessionId,pkg.sessionId)
  assert.equal(r.completed,false)
  assert.doesNotMatch(s.getItem('nob.offlineResume.v1'),/signature|audio\.mp3|description/)
})
test('no new, unversioned, incomplete or different-version session can recover',()=>{
  for(const invalid of [{...pkg,sessionId:null},{...pkg,sessionVersion:null},{...pkg,contentVersion:4},{...pkg,stops:[]}]) {
    const s=fixture()
    assert.equal(rememberResume(s,'walker-1',walk,invalid,now),false)
    s.setItem(key,JSON.stringify(invalid));assert.equal(readResume(s,now),null)
  }
})
test('wrong account, device, new login session, logout and expired refresh cannot recover',()=>{
  for(const change of [s=>login(s,'walker-2'),s=>login(s,'walker-1','login-2'),s=>login(s,'walker-1','login-1','other-device'),
    s=>s.removeItem('nob.access'),s=>s.removeItem('nob.refresh'),s=>login(s,'walker-1','login-1','web-device',now/1000)]) {
    const s=fixture();change(s);assert.equal(readResume(s,now),null)
  }
})
test('token rotation for same login works; corrupt or mismatched claims fail closed',()=>{
  const s=fixture()
  login(s,'walker-1','login-1','web-device',now/1000+1200)
  assert.ok(readResume(s,now))
  s.setItem('nob.access','bad');assert.equal(loginBinding(s,now),null)
  assert.equal(readResume(s,now),null)
})
test('pending completion is reported but conflicting or corrupt outbox cannot recover',()=>{
  const s=fixture(), k='nob.pending.walker-1'
  const pending={userId:'walker-1',tourId:walk.id,sessionId:pkg.sessionId,contentVersion:3,events:[],completed:true}
  s.setItem(k,JSON.stringify(pending));assert.equal(readResume(s,now).completed,true)
  s.setItem(k,JSON.stringify({...pending,sessionId:'other'}));assert.equal(readResume(s,now),null)
  s.setItem(k,'bad');assert.equal(readResume(s,now),null)
})
test('missing package or removed resume marker fails closed; unrelated deletion preserves marker',()=>{
  const s=fixture();forgetResume(s,'walker-2','walk-1');assert.ok(readResume(s,now))
  forgetResume(s,'walker-1','walk-1');assert.equal(readResume(s,now),null)
  assert.equal(rememberResume(s,'walker-1',walk,pkg,now),true)
  s.removeItem(key);assert.equal(readResume(s,now),null)
})
test('refresh transport failure preserves credentials, real rejection signs out',async()=>{
  for(const network of [true,false]){
    const s=fixture();let ended=false
    const api=createApi({storage:s,onSessionEnded:()=>{ended=true},fetchImpl:async url=>{
      if(url.endsWith('/auth/refresh')){
        if(network)throw new TypeError('offline')
        return new Response(JSON.stringify({error:{code:'NO_REFRESH_TOKEN'}}),{status:401,headers:{'Content-Type':'application/json'}})
      }
      return new Response(JSON.stringify({error:{code:'TOKEN_EXPIRED'}}),{status:401,headers:{'Content-Type':'application/json'}})
    }})
    await assert.rejects(api.me.profile())
    assert.equal(Boolean(s.getItem('nob.access')),network)
    assert.equal(ended,!network)
  }
})
