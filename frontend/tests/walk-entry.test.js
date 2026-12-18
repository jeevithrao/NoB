import test from 'node:test'
import assert from 'node:assert/strict'
import { purchaseLabel, walkEntryAction } from '../src/walk-entry.js'

const walk = { id: 'uploaded-real-walk', free: false, price: '₹199' }
const live = { walk, live: true, signedIn: true }
test('a draft preview cannot be purchased; actual published walks have a buy action', () => {
  assert.equal(walkEntryAction({ ...live, walk: { ...walk, previewOnly: true } }), 'unavailable')
  assert.equal(walkEntryAction(live), 'buy')
  assert.equal(purchaseLabel(walk), 'Buy walk')
  assert.equal(purchaseLabel({free: true}), 'Get free walk')
})
test('only current-account bookings change buy into start or resume', () => {
  const booking = { tourId: walk.id, walkStatus: 'not_started' }
  assert.equal(walkEntryAction({ ...live, upcoming: [booking] }), 'start')
  assert.equal(walkEntryAction({ ...live, upcoming: [{ ...booking, walkStatus: 'in_progress' }] }), 'resume')
  assert.equal(walkEntryAction({ ...live, upcoming: [{ ...booking, deviceStatus: 'other_device' }] }), 'bookings')
  assert.equal(walkEntryAction({ ...live, signedIn: false, upcoming: [booking] }), 'buy')
  assert.equal(walkEntryAction({ ...live, live: false, upcoming: [booking] }), 'buy')
  assert.equal(walkEntryAction({ ...live, justPurchased: true }), 'start')
})
test('completed walks point to the passport, not a second purchase', () => {
  assert.equal(walkEntryAction({ ...live, past: [{ tourId: walk.id, walkStatus: 'completed' }] }), 'passport')
  assert.equal(walkEntryAction({ ...live, past: [{ tourId: walk.id, walkStatus: 'not_started' }] }), 'buy')
})

test('local rehearsal is always a dummy purchase, never a real booking', ()=>{
  const walk={id:'draft',testWalk:true,price:'₹200'}
  assert.equal(purchaseLabel(walk),'Dummy buy')
  assert.equal(walkEntryAction({walk,live:true,signedIn:false}),'buy')
  assert.equal(walkEntryAction({walk,live:true,signedIn:false,justPurchased:true}),'start')
})
