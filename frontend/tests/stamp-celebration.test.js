import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldCelebrateStamp, STAMP_CELEBRATION_MS } from '../src/stamp-celebration.js'

const walk = { id: 'walk-1', neighbourhood: 'basavanagudi' }
const summary = { tour_id: walk.id, completed: true, stamp_earned: true }
const active = { live: true, walk, summary }

test('a backend-confirmed first Basavanagudi award triggers the celebration', () => {
  assert.equal(shouldCelebrateStamp(active), true)
})

test('an existing stamp, incomplete walk, or mismatched summary never celebrates', () => {
  for (const patch of [{ stamp_earned: false }, { completed: false }, { tour_id: 'other-walk' }, { stamp_earned: undefined }]) {
    assert.equal(shouldCelebrateStamp({ ...active, summary: { ...summary, ...patch } }), false)
  }
  assert.equal(shouldCelebrateStamp({ ...active, summary: null }), false)
})

test('offline completion waits for server confirmation', () => {
  assert.equal(shouldCelebrateStamp({ ...active, summary: { ...summary, offline: true } }), false)
  assert.equal(shouldCelebrateStamp({ ...active, summary: { tour_id: walk.id, offline: true } }), false)
  assert.equal(shouldCelebrateStamp(active), true)
})

test('rehearsal and preview-only walks cannot award a stamp in either mode', () => {
  for (const flag of ['testWalk', 'previewOnly']) {
    for (const live of [true, false]) {
      assert.equal(shouldCelebrateStamp({ ...active, live, walk: { ...walk, [flag]: true } }), false)
    }
  }
})

test('prototype can demonstrate the animation without requiring a real award', () => {
  assert.equal(shouldCelebrateStamp({ live: false, walk }), true)
  assert.equal(shouldCelebrateStamp({ live: false, walk: null }), false)
})

test('other neighbourhoods may reuse the celebration with their own stamp mark', () => {
  assert.equal(shouldCelebrateStamp({ ...active, walk: { ...walk, neighbourhood: 'malleshwaram' } }), true)
  assert.equal(STAMP_CELEBRATION_MS, 2700)
})
