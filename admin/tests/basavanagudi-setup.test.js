import test from 'node:test'
import assert from 'node:assert/strict'
import { BASAVANAGUDI_ROUTE, buildBasavanagudiSetup, checkpointPath, validateWalkRows, basavanagudiSetupMatches, basavanagudiCodeForRow, suggestBasavanagudiAudio, isBasavanagudiPreset } from '../src/editor.js'

const empty={name:'Basavanagudi',stops:[],route:null}
test('prepared route contains exactly the 21 named audio stops and 12 navigation checkpoints in supplied order',()=>{
  const plan=buildBasavanagudiSetup(empty)
  assert.equal(plan.rows.length,21)
  assert.equal(plan.points.length,33)
  assert.equal([...plan.legs.values()].flat().length,12)
  assert.deepEqual(plan.rows.map(r=>r.sourceCode),['BS1','BS2','BS3','BS4','BS5','BS6','BS7','BS7.5','BS8','BS9','BS10','BS11','BS12','BS13','BS14','BS15','BS16','BS17','BS18','BS19','BS20'])
  assert.deepEqual(plan.points, BASAVANAGUDI_ROUTE.map(([, ,lat,lng])=>[lng,lat]))
  assert.deepEqual(checkpointPath(plan.rows,plan.legs),plan.points)
  assert.deepEqual(plan.points[0],[77.570371,12.942205])
  assert.deepEqual(plan.points.at(-1),[77.568754,12.943668])
  assert.equal(validateWalkRows(plan.rows).length,21)
  assert.equal(basavanagudiSetupMatches(plan.rows,plan.points),true)
  assert.equal(plan.rows[7].form.name,'Outside the temple dravidian style architecture')
  assert.equal(plan.rows[14].form.name,'DVG road and Gandhi Bazaar intersection')
  assert.equal(plan.rows[15].form.name,'Vidyarthi bhavan')
  assert.equal(plan.matched,0)
  assert.equal(plan.unmatched.length,0)
})
test('only the Basavanagudi draft is eligible and loading does not mutate the original',()=>{
  assert.ok(isBasavanagudiPreset({name:' Basavanagudi walk '}))
  assert.ok(!isBasavanagudiPreset({name:'Malleshwaram'}))
  assert.throws(()=>buildBasavanagudiSetup({name:'RT Nagar',stops:[]}))
  const old={...empty,stops:[{id:'a',name:'BS1',lat:12.94,lng:77.57,audio_filename:'existing.mp3',trigger_radius_m:55,narrative_text:'preserve'}]}
  const initial=structuredClone(old)
  const p=buildBasavanagudiSetup(old)
  assert.equal(p.rows[0].id,'a')
  assert.equal(p.rows[0].form.lat,'12.942205')
  assert.equal(p.rows[0].form.narrative_text,'preserve')
  assert.equal(p.rows[0].form.trigger_radius_m,'55')
  assert.equal(p.matched,1)
  assert.deepEqual(old,initial)
})
test('reconcile by unique code, exact name or location; do not reuse conflicting/unmatched old stop IDs',()=>{
  const stops=[
    {id:'old-a',name:'BS7.5',lat:12.942099,lng:77.568167,audio_filename:'a.mp3'},
    {id:'old-b',name:'The DVG umbrella',lat:12.94,lng:77.57,audio_filename:'b.mp3'},
    {id:'old-c',name:'Old park label',lat:12.942205,lng:77.570371,audio_filename:'c.mp3'},
    {id:'conflict',name:'BS2',lat:12.943047,lng:77.569151,audio_filename:'d.mp3'},
    {id:'unrelated',name:'Unrelated old stop',lat:12.91,lng:77.51,audio_filename:'e.mp3'},
    {id:'archived',name:'BS5',archived_at:'2026-01-01',lat:12.942148,lng:77.568256,audio_filename:'f.mp3'}
  ]
  const p=buildBasavanagudiSetup({...empty,stops})
  assert.equal(p.rows[7].id,'old-a')
  assert.equal(p.rows[2].id,'old-b')
  assert.equal(p.rows[0].id,'old-c')
  assert.equal(p.rows[1].id,null)
  assert.equal(p.rows[3].id,null)
  assert.equal(p.rows[4].id,null)
  assert.deepEqual(p.unmatched.map(s=>s.id),['conflict','unrelated'])
})
test('saved stop codes and filename suggestions properly distinguish BS7 from BS7.5 and never guess duplicates',()=>{
  const rows=buildBasavanagudiSetup(empty).rows.map(({sourceCode,...row})=>row)
  assert.equal(basavanagudiCodeForRow(rows[7]),'BS7.5')
  const files=['BS7.5.m4a','BS7.mp4','BS20 - ending.mp3','BS1.mp4','BS1.m4a','narration.wav'].map(name=>({name}))
  assert.deepEqual(suggestBasavanagudiAudio(rows,files).map(x=>x.key),['preset-BS7.5','preset-BS7','preset-BS20','','',''])
})
