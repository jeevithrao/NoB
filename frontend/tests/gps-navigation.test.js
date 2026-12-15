import test from 'node:test'
import assert from 'node:assert/strict'
import { arrivedAt, canAdvance, metres, readFix, reliableFix, offRoute, distanceToLine, watchWalkLocation, MAX_FIX_AGE_MS } from '../src/gps-navigation.js'
const NOW = 100_000, center = [12.94, 77.57]
const point = m => [center[0] + m / 111194.9266, center[1]]
const fix = (m, accuracy = 3, timestamp = NOW) => ({ point: point(m), accuracy, timestamp })
const stop = { coords: center, radius: 30 }
const position = (m, accuracy, timestamp = NOW) => ({ coords: { latitude: point(m)[0], longitude: center[1], accuracy }, timestamp })

test('arrival requires the fix and its uncertainty to fit inside the configured radius', () => {
  assert.equal(arrivedAt(fix(10, 3), stop, NOW), true)
  assert.equal(arrivedAt(fix(28, 3), stop, NOW), false)
  assert.equal(arrivedAt(fix(40, 20), stop, NOW), false)
  assert.equal(arrivedAt(fix(0, 26), stop, NOW), false)
  assert.equal(arrivedAt(fix(0, 0), stop, NOW), true)
  assert.equal(arrivedAt(fix(0, 100), { ...stop, radius: 500 }, NOW), false)
  assert.equal(arrivedAt(fix(30, 0), { coords: center, radius: 25 }, NOW), false)
})
test('old, future, invalid and non-finite GPS fixes never confirm arrival', () => {
  for (const p of [position(0, undefined), position(0, -1), position(0, Infinity), position(0, 5, NOW - MAX_FIX_AGE_MS), position(0, 5, NOW + 1001), { coords: { latitude: 91, longitude: 1, accuracy: 1 }, timestamp: NOW }]) {
    assert.equal(readFix(p, NOW), null)
  }
  assert.equal(reliableFix(fix(0, 4, NOW - MAX_FIX_AGE_MS), NOW), false)
  assert.equal(arrivedAt(fix(0, 4, NOW - MAX_FIX_AGE_MS), stop, NOW), false)
  assert.equal(readFix(position(0, 25), NOW).accuracy, 25)
  assert.equal(metres(center, [999, 0]), Infinity)
})
test('only next stop can advance; overlapping arrivals need manual confirmation', () => {
  const current = { ...stop, coords: point(-100) }
  assert.equal(canAdvance(fix(0), current, stop, NOW), true)
  assert.equal(canAdvance(fix(0, 30), current, stop, NOW), false)
  assert.equal(canAdvance(fix(0), stop, { ...stop, coords: point(10) }, NOW), false)
  assert.equal(canAdvance(fix(0), current, null, NOW), false)
})
test('off-route indication requires reliable fix and recorded geometry; uses bends not vertices only', () => {
  const line = [point(-100), center, point(100)]
  assert.ok(distanceToLine(point(50), line) < 0.01)
  assert.equal(offRoute(fix(160, 5), {source:'recorded',line}, NOW), false)
  assert.equal(offRoute(fix(180, 5), {source:'recorded',line}, NOW), true)
  assert.equal(offRoute(fix(200, 80), {source:'recorded',line}, NOW), false)
  assert.equal(offRoute(fix(200, 1), {source:'straight',line}, NOW), false)
  assert.equal(offRoute(fix(200, 1), {source:'recorded',line:[]}, NOW), false)
})
function harness(permissions) {
  const events = [], timers = new Map(); let t=NOW, seq=0, ok, error, cleared, options
  const geolocation = { watchPosition(a,b,c) { ok=a;error=b;options=c;return 7 }, clearWatch(id) { cleared=id } }
  const stop = watchWalkLocation({geolocation,permissions,onChange:x=>events.push(x),now:()=>t,setTimer:(fn,ms)=>{timers.set(++seq,{fn,at:t+ms});return seq},clearTimer:id=>timers.delete(id)})
  const tick = ms => { t+=ms; for(const [id,timer] of [...timers]) if(timer.at<=t){timers.delete(id);timer.fn()} }
  return {events, timers, stop, options, tick, get now(){return t}, get cleared(){return cleared}, success:(m=0,accuracy=3,timestamp=t)=>ok(position(m,accuracy,timestamp)), error:code=>error({code})}
}
test('watch clears weak, denied, unavailable and stale positions, then recovers', () => {
  const h=harness()
  assert.equal(h.events.at(-1).status,'pending')
  assert.equal(h.options.enableHighAccuracy,true)
  h.success(); assert.equal(h.events.at(-1).status,'ok')
  h.tick(1);h.success(0,100);assert.equal(h.events.at(-1).status,'weak')
  h.tick(1);h.success();assert.equal(h.events.at(-1).status,'ok')
  h.error(1);assert.deepEqual(h.events.at(-1),{status:'denied',fix:null})
  h.tick(1);h.success();h.error(2);assert.deepEqual(h.events.at(-1),{status:'unavailable',fix:null})
  h.tick(1);h.success();h.tick(MAX_FIX_AGE_MS);assert.deepEqual(h.events.at(-1),{status:'unavailable',fix:null})
  h.tick(1);h.success();assert.equal(h.events.at(-1).status,'ok')
  const n=h.events.length;h.stop();h.tick(MAX_FIX_AGE_MS);h.success();h.error(1)
  assert.equal(h.cleared,7);assert.equal(h.timers.size,0);assert.equal(h.events.length,n)
})
test('duplicate and out-of-order fixes do not re-advance or keep stale state alive', () => {
  const h=harness();h.success();h.tick(1000);h.success(20,3,NOW);h.success(10,3,NOW-1)
  assert.equal(h.events.length,2)
  h.tick(MAX_FIX_AGE_MS-1000);assert.equal(h.events.at(-1).status,'unavailable')
  h.stop()
})
test('permission revocation clears a previously valid fix and late callbacks are ignored', async () => {
  let cb,removed=false
  const status={state:'granted',addEventListener:(name,fn)=>{cb=fn},removeEventListener:(name,fn)=>{removed=cb===fn}}
  const h=harness({query:async()=>status});await new Promise(resolve=>setImmediate(resolve))
  h.success();assert.equal(h.events.at(-1).status,'ok')
  status.state='denied';cb();assert.deepEqual(h.events.at(-1),{status:'denied',fix:null})
  h.tick(1);h.success();assert.equal(h.events.at(-1).status,'denied')
  status.state='granted';cb();h.success();assert.equal(h.events.at(-1).status,'ok')
  h.stop();assert.equal(removed,true)
})
test('unsupported location immediately offers a manual fallback', () => {
  const events=[];const stop=watchWalkLocation({onChange:x=>events.push(x)});assert.deepEqual(events,[{status:'unavailable',fix:null}]);stop()
})
