import test from 'node:test'
import assert from 'node:assert/strict'
import { draftFields, validateDraft, parsePaise } from '../src/editor.js'
import { createAdminApi } from '../src/api.js'
const ID='00000000-0000-0000-0000-000000000001'
const valid={...draftFields(),name:'Market walk',price:'199.05'}
test('new drafts start without a price or name, using existing city spelling',()=>{const f=draftFields();assert.equal(f.price,'');assert.equal(f.city,'Bangalore');assert.throws(()=>validateDraft(f),/name is required/)})
test('rupee conversion is exact, with database integer limit',()=>{for(const [s,p] of [['199.05',19905],['0.01',1],['10',1000],['1.1',110],['21474836.47',2147483647]])assert.equal(parsePaise(s),p);for(const s of ['1e2','-1','2.999','21474836.48','1,200',''])assert.throws(()=>parsePaise(s))})
test('free and paid prices stay consistent',()=>{assert.equal(validateDraft({...valid,is_free:true,price:'broken'}).price_paise,0);assert.throws(()=>validateDraft({...valid,price:'0'}),/positive price/);assert.equal(validateDraft(valid).is_free,false)})
test('optional fields normalize and publication is never in payload',()=>{const p=validateDraft({...valid,name:' Market ',description:' Story ',duration_min:'45',distance_km:'1.25',difficulty:'Easy',is_published:true,neighbourhood_id:ID});assert.equal(p.name,'Market');assert.equal(p.description,'Story');assert.equal(p.duration_min,45);assert.equal(p.distance_km,1.25);assert.equal(p.neighbourhood_id,ID);assert.equal(p.is_published,undefined);assert.equal(p.theme,null)})
test('invalid duration, distance, difficulty and neighbourhood rejected',()=>{for(const patch of [{duration_min:'0'},{duration_min:'1441'},{duration_min:'1.5'},{distance_km:'1000'},{distance_km:'-1'},{distance_km:'1.001'},{difficulty:'fast'},{neighbourhood_id:'../bad'}])assert.throws(()=>validateDraft({...valid,...patch}))})
test('database string limits and whitespace validation',()=>{for(const patch of [{name:' '},{city:' '},{name:'x'.repeat(256)},{city:'x'.repeat(101)},{description:'x'.repeat(10001)},{theme:'x'.repeat(51)},{start_point:'x'.repeat(256)}])assert.throws(()=>validateDraft({...valid,...patch}))})
test('editing prepopulates fields without dropping paise or null values',()=>{const f=draftFields({name:'X',price_paise:12301,is_free:false,neighbourhood_id:ID,duration_min:50,distance_km:1.2});assert.equal(f.price,'123.01');assert.equal(f.duration_min,'50');assert.equal(f.distance_km,'1.2');assert.equal(f.neighbourhood_id,ID);assert.equal(f.description,'')})
const res=(data,status=200)=>new Response(JSON.stringify(data),{status})
function fixture({writeStatus=200,published=false}={}){let calls=[];const api=createAdminApi({base:'http://localhost:8000',deviceId:'fixture',fetcher:async(url,opt)=>{calls.push({url,opt});if(url.endsWith('/auth/admin/login'))return res({access_token:'test',user:{role:'admin'}});if(opt.method==='GET')return res([]);return res({id:ID,is_published:published},writeStatus)}});return {api,calls}}
async function signIn(api){await api.login('admin@example.test','test')}
test('no draft mutation while unauthenticated',async()=>{const {api,calls}=fixture();await assert.rejects(api.createDraft(validateDraft(valid)),/Sign in first/);assert.equal(calls.length,0)})
test('create uses POST and update uses version-guarded PUT, with bearer',async()=>{const {api,calls}=fixture();await signIn(api);const body=validateDraft(valid);await api.createDraft(body);await api.updateDraft(ID,4,body);assert.equal(calls[2].opt.method,'POST');assert.equal(calls[3].opt.method,'PUT');assert.equal(calls[3].url,`http://localhost:8000/admin/tours/${ID}?draft_version=4`);assert.equal(calls[3].opt.headers.Authorization,'Bearer test');assert.deepEqual(JSON.parse(calls[3].opt.body),body)})
test('unsafe IDs, versions and publish fields rejected before HTTP request',async()=>{const {api,calls}=fixture();await signIn(api);for(const f of [()=>api.updateDraft('../bad',4,{}),()=>api.updateDraft(ID,0,{}),()=>api.updateDraft(ID,1.2,{}),()=>api.createDraft({is_published:true}),()=>api.updateDraft(ID,4,{content_version:20})])assert.throws(f);assert.equal(calls.length,2)})
test('conflict is surfaced, never retried automatically',async()=>{const {api,calls}=fixture({writeStatus:409});await signIn(api);await assert.rejects(api.updateDraft(ID,4,validateDraft(valid)),/Reload the walk/);assert.equal(calls.length,3);assert.ok(api.isSignedIn())})
test('published or malformed mutation response cannot be treated as success',async()=>{const {api}=fixture({published:true});await signIn(api);await assert.rejects(api.createDraft(validateDraft(valid)),/could not be confirmed/)})
test('city query encoded, includes empty neighbourhoods',async()=>{const {api,calls}=fixture();await signIn(api);await api.neighbourhoods('Bangalore & city=bad');const u=new URL(calls.at(-1).url);assert.equal(u.pathname,'/neighbourhoods');assert.equal(u.searchParams.get('city'),'Bangalore & city=bad');assert.equal(u.searchParams.get('include_empty'),'true')})

test('admin metadata includes editable recommended windows, languages and visibility',()=>{
  const form={...valid,coming_soon:true,windowsText:'7 AM–12 PM\n6–8 PM',timing_note:'Provisional',languagesText:'English, Kannada'}
  const body=validateDraft(form)
  assert.deepEqual(body.recommended_windows,['7 AM–12 PM','6–8 PM'])
  assert.deepEqual(body.languages,['English','Kannada'])
  assert.equal(body.coming_soon,true);assert.equal(body.timing_note,'Provisional')
  assert.throws(()=>validateDraft({...form,windowsText:'a\nb\nc\nd\ne'}),/four/)
  assert.throws(()=>validateDraft({...form,timing_note:'x'.repeat(501)}),/500/)
})
