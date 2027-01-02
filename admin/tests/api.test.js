import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminApi} from '../src/api.js'
const ID='00000000-0000-0000-0000-000000000001'
const token='mock-admin-access'
const auth={access_token:token,refresh_token:'never-used',user:{email:'admin@example.test',full_name:'Admin',role:'admin'}}
const res=(data,status=200)=>new Response(status===204?null:JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
function fixture(overrides={}){let calls=[],expired=[];const f=async(url,opt)=>{const p=new URL(url).pathname;calls.push({p,opt});if(overrides[p])return overrides[p](opt);if(p==='/auth/admin/login')return res(auth);if(p==='/auth/logout')return res(null,204);if(p===`/admin/tours/${ID}`)return res({id:ID,problems:[],stops:[]});return res([])};return {api:createAdminApi({base:'http://localhost:8000',deviceId:'test-device',fetcher:f,onExpired:x=>expired.push(x)}),calls,expired}}
const signIn=api=>api.login('admin@example.test','mock-secret')
test('access is rejected before login',async()=>{const {api,calls}=fixture();await assert.rejects(api.tours(),/Sign in first/);assert.equal(calls.length,0)})
test('login verifies server authorization; only access token in subsequent calls',async()=>{const {api,calls}=fixture();assert.equal((await signIn(api)).email,'admin@example.test');assert.equal(api.isSignedIn(),true);assert.equal(calls[0].opt.headers.Authorization,undefined);assert.equal(JSON.parse(calls[0].opt.body).device_identifier,'test-device');assert.equal(calls[1].opt.headers.Authorization,`Bearer ${token}`);assert.equal(calls[1].opt.cache,'no-store');assert.equal(calls[1].opt.credentials,'omit');assert.equal(calls[1].opt.redirect,'error');await api.tours();assert.equal(calls[2].opt.headers.Authorization,`Bearer ${token}`);assert.ok(!JSON.stringify(calls.slice(1)).includes('never-used'))})
test('ordinary account never gets admin token or calls protected API',async()=>{const {api,calls}=fixture({'/auth/admin/login':()=>res({...auth,user:{...auth.user,role:'user'}})});await assert.rejects(signIn(api),{status:403});assert.equal(api.isSignedIn(),false);assert.equal(calls.length,1)})
test('backend denies forged admin claim',async()=>{const {api}=fixture({'/admin/tours':()=>res({},403)});await assert.rejects(signIn(api),{status:403});assert.equal(api.isSignedIn(),false)})
test('missing or malformed role/token fails closed',async()=>{const {api}=fixture({'/auth/admin/login':()=>res({user:{role:'admin'}})});await assert.rejects(signIn(api));assert.equal(api.isSignedIn(),false)})
test('expired token clears session and notifies once',async()=>{let n=0;const {api,expired}=fixture({'/admin/tours':()=>++n===1?res([]):res({},401)});await signIn(api);await assert.rejects(api.tours(),{status:401});assert.equal(api.isSignedIn(),false);assert.equal(expired.length,1)})
test('403 after login clears admin session',async()=>{let n=0;const {api,expired}=fixture({'/admin/tours':()=>++n===1?res([]):res({},403)});await signIn(api);await assert.rejects(api.tours(),{status:403});assert.equal(api.isSignedIn(),false);assert.equal(expired.length,1)})
test('temporary API failures retain authenticated session for retry',async()=>{const {api}=fixture({'/admin/purchases':()=>res({},503)});await signIn(api);await assert.rejects(api.purchases(),{status:503});assert.equal(api.isSignedIn(),true)})
test('logout invalidates local access even if API fails',async()=>{const {api}=fixture({'/auth/logout':()=>res({},503)});await signIn(api);await assert.rejects(api.logout());assert.equal(api.isSignedIn(),false);await assert.rejects(api.tours())})
test('logout sends bearer and subsequent call blocked',async()=>{const {api,calls}=fixture();await signIn(api);await api.logout();assert.equal(calls.at(-1).p,'/auth/logout');assert.equal(calls.at(-1).opt.headers.Authorization,`Bearer ${token}`);assert.equal(api.isSignedIn(),false)})
test('a stale response after logout is discarded',async()=>{let resolve;const {api}=fixture({'/admin/purchases':()=>new Promise(r=>resolve=r)});await signIn(api);const pending=api.purchases();await api.logout();resolve(res([{private:true}]));await assert.rejects(pending,/Session changed/)})
test('concurrent login prevented',async()=>{let resolve;const {api}=fixture({'/auth/admin/login':()=>new Promise(r=>resolve=r)});const pending=signIn(api);await assert.rejects(signIn(api),/already active/);resolve(res(auth));await pending})
test('no invalid IDs or pagination passed to API',async()=>{const {api,calls}=fixture();await signIn(api);assert.throws(()=>api.tour('../auth/logout'));assert.throws(()=>api.tours(0,0));assert.throws(()=>api.audit(25,-1));assert.equal(calls.length,2);assert.equal((await api.tour(ID)).id,ID)})
test('invalid list and detail response rejected',async()=>{const {api}=fixture({'/admin/audit':()=>res({}),[`/admin/tours/${ID}`]:()=>res({id:ID})});await signIn(api);await assert.rejects(api.audit(),/Invalid list/);await assert.rejects(api.tour(ID),/Invalid tour/)})
test('HTTPS required for nonlocal API and no URL credentials allowed',()=>{for(const base of ['http://example.test','https://user:pass@example.test','https://example.test?x=y'])assert.throws(()=>createAdminApi({base,deviceId:'test'}));assert.doesNotThrow(()=>createAdminApi({base:'https://example.test/api',deviceId:'test'}))})
test('new client has no remembered login',async()=>{const {api}=fixture();await signIn(api);assert.equal(fixture().api.isSignedIn(),false)})

test('photo mutations are version-guarded, authenticated, and preview accepts legacy JPEG bytes',async()=>{
  const path=`/admin/tours/${ID}/photos/cover`
  const {api,calls}=fixture({[path]: opt=> opt.method==='GET'?new Response(new Uint8Array([255,216,255,217]),{headers:{'Content-Type':'image/jpeg'}}):res({id:ID,is_published:false,content_version:3,cover_image:opt.method==='DELETE'?null:'tours/test.jpg',gallery_images:[]})})
  await signIn(api)
  const file=new File(['photo'],'example.png',{type:'image/png'})
  const data=await api.uploadPhoto(ID,'cover',2,file)
  assert.equal(data.content_version,3);assert.equal(calls.at(-1).opt.method,'PUT');assert.equal(calls.at(-1).opt.headers.Authorization,`Bearer ${token}`);assert.ok(calls.at(-1).opt.body instanceof FormData)
  assert.equal(calls.at(-1).opt.headers['Content-Type'],undefined)
  const blob=await api.previewPhoto(ID,'cover');assert.equal(blob.type,'image/jpeg')
  assert.equal((await api.removePhoto(ID,'cover',2)).cover_image,null)
  assert.throws(()=>api.uploadPhoto(ID,'../cover',2,file),/Invalid photo slot/)
  assert.throws(()=>api.uploadPhoto(ID,'cover',2,new File(['bad'],'file.svg')),/Choose a JPEG/)
  await assert.rejects(api.uploadPhoto(ID,'cover',3,file),/could not be confirmed/)
})

test('walk photo preview accepts WebP but rejects unrelated content',async()=>{
  let mime='image/webp'
  const path=`/admin/tours/${ID}/photos/cover`
  const {api,calls}=fixture({[path]:()=>new Response(new Uint8Array([82,73,70,70]),{headers:{'Content-Type':mime}})})
  await signIn(api)
  assert.equal((await api.previewPhoto(ID,'cover')).type,'image/webp')
  assert.equal(calls.at(-1).opt.headers.Accept,'image/webp, image/jpeg')
  assert.equal(calls.at(-1).opt.cache,'no-store')
  mime='image/svg+xml'
  await assert.rejects(api.previewPhoto(ID,'cover'),/Invalid photo response/)
})
