import test from 'node:test'
import assert from 'node:assert/strict'
import { distanceMeters } from '../../shared/geo.ts'

// Known field checkpoints and physically meaningful edge cases.
test('returns metres, symmetric and zero at same point', () => {
  const a = [12.942026, 77.569701], b = [12.942251, 77.569782]
  assert.equal(distanceMeters(...a, ...a), 0)
  const d = distanceMeters(...a, ...b)
  assert.ok(d > 26 && d < 27)
  assert.equal(d, distanceMeters(...b, ...a))
})
test('preserves the 30 metre checkpoint boundary', () => {
  const start = [12.942026, 77.569701]
  const degrees = m => m * 180 / (Math.PI * 6371000)
  assert.ok(distanceMeters(...start, start[0] + degrees(29.9), start[1]) < 30)
  assert.ok(distanceMeters(...start, start[0] + degrees(30.1), start[1]) > 30)
})
test('handles antipodal and antimeridian coordinates without numeric failure', () => {
  assert.ok(Math.abs(distanceMeters(0,0,0,180) - Math.PI * 6371000) < 1e-6)
  const antimeridian = distanceMeters(0,179.999,0,-179.999)
  assert.ok(antimeridian > 222 && antimeridian < 223)
})
test('invalid coordinates never trigger a checkpoint', () => {
  for (const coords of [[NaN,0,0,0],[Infinity,0,0,0],[91,0,0,0],[0,181,0,0],[null,0,0,0],['12',0,0,0]]) {
    const d = distanceMeters(...coords)
    assert.ok(Number.isNaN(d))
    assert.equal(d <= 30, false)
  }
})
