import test from 'node:test'
import assert from 'node:assert/strict'
import {parseCheckpointList,applyCheckpoint,newWalkRow,mapViewport,validateWalkRows} from '../src/editor.js'

test('bulk copy works for CSV, quoted names, spreadsheet tabs, and field notes',()=>{
  assert.deepEqual(parseCheckpointList('name,latitude,longitude\n"Temple, gate",12.942148,77.568256\nWater tank\t12.942026\t77.569701'),[
    {name:'Temple, gate',lat:12.942148,lng:77.568256},
    {name:'Water tank',lat:12.942026,lng:77.569701}])
  assert.deepEqual(parseCheckpointList('1. 12.942205/77.570371\n2. 12.942026/77.569701 - Water tank\n7. Watch tower - 12.943047/77.569151'),[
    {name:'Checkpoint 1',lat:12.942205,lng:77.570371},
    {name:'Water tank',lat:12.942026,lng:77.569701},
    {name:'Watch tower',lat:12.943047,lng:77.569151}])
})
test('invalid input fails as a whole with a line number',()=>{
  assert.throws(()=>parseCheckpointList('Valid,12,77\nInvalid,999,77'),/Line 2/)
  assert.throws(()=>parseCheckpointList('Name,12,77,extra'),/Line 1/)
  assert.throws(()=>parseCheckpointList('1. 12/77 13/78'),/one coordinate pair/)
  assert.throws(()=>parseCheckpointList(Array(201).fill('Name,12,77').join('\n')),/200/)
  assert.throws(()=>parseCheckpointList(''),/1–200/)
})
test('map projection round trips and supports empty drafts and custom zoom',()=>{
  const points=[[77.569701,12.942026],[77.569151,12.943047]]
  const f=mapViewport(points)
  for(const point of points){
    const output=f.unproject(...f.project(point))
    assert.ok(Math.abs(output[0]-point[0])<1e-8)
    assert.ok(Math.abs(output[1]-point[1])<1e-8)
  }
  const view=mapViewport([],800,400,{center:points[0],z:15})
  assert.deepEqual(view.project(points[0]).map(Math.round),[400,200])
  assert.equal(view.z,15)
  assert.ok(view.tiles.length<=24)
})
test('placed pins are rounded, retain existing audio and name, and validate for save',()=>{
  const row=newWalkRow('a'); row.form.name='Existing';row.locationInput='old';row.file=new File(['x'],'audio.mp3')
  applyCheckpoint(row,[77.569701123,12.942026456])
  assert.equal(row.form.name,'Existing')
  assert.equal(row.locationInput,'')
  assert.ok(row.file)
  assert.deepEqual(validateWalkRows([row]),[{name:'Existing',lat:12.9420265,lng:77.5697011,trigger_radius_m:30}])
})
