import test from 'node:test'
import assert from 'node:assert/strict'
import { afterSplash, afterIntro } from '../src/entry-flow.js'

test('signed-out live visitors always see the introduction, including returning devices', () => {
  assert.equal(afterSplash({live:true, signedIn:false, seenIntro:true}), 'about')
  assert.equal(afterSplash({live:true, signedIn:false}), 'about')
  assert.equal(afterIntro({live:true, signedIn:false}), 'welcome')
})
test('signed-in users retain their session, with consent taking precedence', () => {
  assert.equal(afterSplash({live:true, signedIn:true}), 'home')
  assert.equal(afterSplash({live:true, signedIn:true, consentRequired:true}), 'consent')
  assert.equal(afterSplash({live:true, signedIn:true, replay:true}), 'about')
  assert.equal(afterIntro({live:true, signedIn:true}), 'home')
})
test('prototype has the same introduction and welcome as live guests', () => {
  assert.equal(afterSplash({live:false}), 'about')
  assert.equal(afterIntro({live:false}), 'welcome')
})
