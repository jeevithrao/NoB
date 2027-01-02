import test from 'node:test'
import assert from 'node:assert/strict'
import {routeDirectionMarkers} from '../src/route-directions.js'

test('only saved routes get arrows, never approximate stop-guide lines',()=>{
  assert.deepEqual(routeDirectionMarkers({source:'straight',line:[[12,77],[12,77.01]]}),[])
  assert.deepEqual(routeDirectionMarkers({source:'recorded',line:[[12,77],[12,77]]}),[])
})
test('arrows follow direction and reverse when route is reversed',()=>{
  const line=[[12.94,77.57],[12.945,77.57],[12.945,77.575]]
  const forward=routeDirectionMarkers({source:'recorded',line})
  assert.ok(forward.length>2)
  assert.ok(Math.abs(forward[0].angle)<1)
  assert.ok(Math.abs(forward.at(-1).angle-90)<1)
  const reverse=routeDirectionMarkers({source:'recorded',line:[...line].reverse()})
  assert.ok(Math.abs(reverse[0].angle+90)<1)
  assert.ok(Math.abs(Math.abs(reverse.at(-1).angle)-180)<1)
})
test('long and repeated paths have bounded, finite markers',()=>{
  const markers=routeDirectionMarkers({source:'recorded',line:[[0,0],[0,0],[0,90]]})
  assert.equal(markers.length,40)
  assert.ok(markers.every(m=>m.point.every(Number.isFinite)&&Number.isFinite(m.angle)))
})
