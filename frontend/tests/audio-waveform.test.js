import test from 'node:test'
import assert from 'node:assert/strict'
import { playbackPosition, barFill, WAVE_HEIGHTS } from '../src/audio-waveform.js'

test('waveform uses bounded media time and ignores invalid metadata', () => {
  assert.deepEqual(playbackPosition(5, 20), { total: 20, elapsed: 5, progress: 0.25 })
  assert.deepEqual(playbackPosition(25, 20), { total: 20, elapsed: 20, progress: 1 })
  assert.deepEqual(playbackPosition(-4, 20), { total: 20, elapsed: 0, progress: 0 })
  assert.deepEqual(playbackPosition(10, Infinity), { total: 0, elapsed: 0, progress: 0 })
  assert.deepEqual(playbackPosition(NaN, 20), { total: 20, elapsed: 0, progress: 0 })
})

test('played bars fill in sequence, including partial bars', () => {
  const len = WAVE_HEIGHTS.length
  assert.equal(len, 48)
  assert.equal(barFill(0, 0), 0)
  assert.equal(barFill(1, len - 1), 100)
  assert.equal(barFill(1 / len, 0), 100)
  assert.equal(barFill(1 / len, 1), 0)
  assert.equal(barFill(0.5 / len, 0), 50)
  assert.equal(barFill(0.25, 11), 100)
  assert.equal(barFill(0.25, 12), 0)
})
