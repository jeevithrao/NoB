import test from 'node:test'
import assert from 'node:assert/strict'
import {walkRouteRows,newWalkRow,validateWalkRows,walkRowMatches,routeMapPoints,mapViewport,validateMp3} from '../src/editor.js'
import {createAdminApi} from '../src/api.js'
const a='00000000-0000-0000-0000-000000000001',b='00000000-0000-0000-0000-000000000002'
const tour={stops:[{id:a,order_index:1,name:'Existing',lat:12.9,lng:77.6,trigger_radius_m:60,narrative_text:'Keep me',blurb:'Old note'},{id:b,order_index:2,archived_at:'2026-01-01'}]}
test('table excludes archived stops, retains metadata and sends only exposed fields',()=>{
  const rows=walkRouteRows(tour)
  assert.equal(rows.length,1);assert.equal(rows[0].form.narrative_text,'Keep me')
  rows[0].form.name='Edited';assert.deepEqual(validateWalkRows(rows),[{name:'Edited',lat:12.9,lng:77.6}])
  assert.equal(tour.stops[0].name,'Existing')
})
test('new row receives default trigger radius, all rows validated before saving',()=>{
  const row=newWalkRow('new-1')
  assert.throws(()=>validateWalkRows([row]),/Stop 1/)
  Object.assign(row.form,{name:'New',lat:'12.91',lng:'77.61'})
  assert.deepEqual(validateWalkRows([row]),[{name:'New',lat:12.91,lng:77.61,trigger_radius_m:30}])
  assert.throws(()=>validateWalkRows([row,row]),/Duplicate/)
  assert.throws(()=>validateWalkRows(Array.from({length:201},(_,i)=>newWalkRow('new'+i))),/200/)
})
test('MP3 validation, removal and file replacement mutually exclusive',()=>{
  const row=walkRouteRows(tour)[0]
  row.file=new File(['x'],'voice.mp3')
  assert.doesNotThrow(()=>validateMp3(row.file))
  row.removeAudio=true;assert.throws(()=>validateWalkRows([row]),/remove or replace/)
  assert.throws(()=>validateMp3(new File(['x'],'voice.wav')),/MP3/)
  assert.throws(()=>validateMp3(new File([],'voice.mp3')),/MP3/)
})
test('pin numbers follow table order; incomplete/invalid coordinates omitted',()=>{
  const rows=[walkRouteRows(tour)[0],newWalkRow('new-1'),newWalkRow('new-2')]
  Object.assign(rows[2].form,{name:'Third',lat:'12.91',lng:'77.62'})
  assert.deepEqual(routeMapPoints(rows).map(p=>[p.index,p.point]),[[1,[77.6,12.9]],[3,[77.62,12.91]]])
  assert.equal(walkRowMatches(tour.stops[0],{name:'Existing',lat:12.9,lng:77.6}),true)
  assert.equal(walkRowMatches(tour.stops[0],{name:'Existing',lat:12.91,lng:77.6}),false)
})
test('map viewport fits coordinates using consistent lat/lng and bounded visible tiles',()=>{
  const p=[[77.6,12.9],[77.61,12.91]]
  const f=mapViewport(p)
  const [x,y]=f.project(p[0]),[x2,y2]=f.project(p[1])
  assert.ok(x<x2&&y>y2);assert.ok(x>=0&&x2<=800&&y<=400&&y2>=0)
  assert.ok(f.tiles.length<=24)
  assert.equal(mapViewport([[0,90]]),null)
  assert.equal(mapViewport([]),null)
})
test('audio detach is authenticated, versioned and confirmed',async()=>{
  const calls=[]
  const api=createAdminApi({base:'http://localhost:8000',deviceId:'unit-test',fetcher:async(url,opt)=>{
    calls.push([url,opt])
    return new Response(JSON.stringify(url.includes('/auth/admin/login')?{access_token:'test',user:{role:'admin'}}:opt.method==='GET'?[]:{id:b,audio_filename:null}),{status:200})
  }})
  await assert.rejects(()=>api.removeAudio(a,b,2))
  await api.login('admin@test.local','fake')
  await api.removeAudio(a,b,2)
  const [url,opt]=calls.at(-1)
  assert.ok(url.endsWith('/stops/'+b+'/audio?draft_version=2'))
  assert.equal(opt.method,'DELETE');assert.equal(opt.headers.Authorization,'Bearer test')
})
