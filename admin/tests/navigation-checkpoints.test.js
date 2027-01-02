import test from 'node:test'
import assert from 'node:assert/strict'
import {checkpointPath, splitCheckpointLegs, newRouteCheckpoint, legKey, orphanCheckpointCount, parseLegCheckpointList, validateNarration, validateWalkRows} from '../src/editor.js'
const row=(key,lat,lng)=>({key,id:key,form:{name:key,lat:String(lat),lng:String(lng),trigger_radius_m:'30'}})
const stops=[row('a',12.9,77.6),row('b',12.91,77.61),row('c',12.92,77.62)]
test('checkpoints shape the exact stored route without becoming stops',()=>{
  const legs=new Map([
    [legKey(stops[0],stops[1]),[newRouteCheckpoint([77.605,12.901]),newRouteCheckpoint([77.606,12.906])]],
    [legKey(stops[1],stops[2]),[newRouteCheckpoint([77.615,12.913])]]
  ])
  const path=checkpointPath(stops,legs)
  assert.deepEqual(path,[[77.6,12.9],[77.605,12.901],[77.606,12.906],[77.61,12.91],[77.615,12.913],[77.62,12.92]])
  assert.equal(validateWalkRows(stops).length,3)
  const saved=splitCheckpointLegs(stops,path)
  assert.deepEqual(checkpointPath(stops,saved),path)
  assert.equal(orphanCheckpointCount([stops[0],stops[2],stops[1]],legs),3)
})
test('legacy geometry is not silently reinterpreted if stop pins are not exact ordered vertices',()=>{
  assert.equal(splitCheckpointLegs(stops,[[77.6,12.9],[77.61001,12.91],[77.62,12.92]]),null)
  assert.equal(splitCheckpointLegs(stops,[[77.62,12.92],[77.61,12.91],[77.6,12.9]]),null)
})
test('unfinished intermediate checkpoint prevents route save',()=>{
  const legs=new Map([[legKey(stops[0],stops[1]),[newRouteCheckpoint()]]])
  assert.throws(()=>checkpointPath(stops,legs),/Checkpoint 1\.1/)
})
test('audio upload allows MPEG-4 and other supported audio formats',()=>{
  for(const name of ['track.mp3','track.M4A','track.mp4','track.aac','track.wav','track.ogg'])assert.doesNotThrow(()=>validateNarration({name,size:100}))
  for(const name of ['track.exe','track.mov','file.txt'])assert.throws(()=>validateNarration({name,size:100}))
  assert.throws(()=>validateNarration({name:'track.mp4',size:25*1024*1024+1}))
})
test('bulk leg entry supports a single point and ordered coordinate notes',()=>{
  assert.deepEqual(parseLegCheckpointList('12.901,77.605'),[[77.605,12.901]])
  assert.deepEqual(parseLegCheckpointList('1. 12.901/77.605 - junction\n2. 12.906/77.606 - turn'),[[77.605,12.901],[77.606,12.906]])
  assert.throws(()=>parseLegCheckpointList('91,77.6'),/Line 1/)
})
