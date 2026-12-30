import test from 'node:test'
import assert from 'node:assert/strict'
import {parseRoutePointList, parseCheckpointList} from '../src/editor.js'

test('paste ordered coordinates in phone field-notes format, preserving geometry separate from stops',()=>{
  assert.deepEqual(parseRoutePointList('1. 12.942205/77.570371\n2. 12.942026/77.569701 - Water tank\n3. Watch tower - 12.943047/77.569151'),[[77.570371,12.942205],[77.569701,12.942026],[77.569151,12.943047]])
  assert.deepEqual(parseRoutePointList('latitude,longitude\n12.9,77.6\n12.91,77.61'),[[77.6,12.9],[77.61,12.91]])
})
test('rejects invalid, ambiguous and incomplete routes before replacing anything',()=>{
  assert.throws(()=>parseRoutePointList('12,77\n91,77'),/Line 2/)
  assert.throws(()=>parseRoutePointList('12/77 13/78\n12,77'),/one latitude/)
  assert.throws(()=>parseRoutePointList('12,77'),/2–5000/)
  assert.throws(()=>parseRoutePointList('12,77\n12,77'),/different points/)
})

test('unnumbered field notes keep the latitude integer portion',()=>{
  assert.deepEqual(parseRoutePointList('12.942205/77.570371\n12.942026/77.569701'),[[77.570371,12.942205],[77.569701,12.942026]])
  assert.equal(parseCheckpointList('12.942026/77.569701 - Water tank')[0].lat,12.942026)
})
