// Provisional beta thresholds. They need validation on real devices and routes.
export const MAX_FIX_AGE_MS = 20_000
export const MAX_ACCURACY_M = 25
export const OFF_ROUTE_M = 60
const R = 6371000
const rad = d => d * Math.PI / 180
export const validLatLng = p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180
export function metres(a, b) {
  if (!validLatLng(a) || !validLatLng(b)) return Infinity
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))))
}
export const stopRadius = stop => Number.isFinite(stop?.radius) && stop.radius >= 20 && stop.radius <= 500 ? stop.radius : 30
export function readFix(position, now = Date.now()) {
  const p = position?.coords
  const point = [p?.latitude, p?.longitude]
  const accuracy = p?.accuracy, timestamp = position?.timestamp
  if (!validLatLng(point) || !Number.isFinite(accuracy) || accuracy < 0 || !Number.isFinite(timestamp) || timestamp <= 0 || timestamp > now + 1000 || now - timestamp >= MAX_FIX_AGE_MS) return null
  return { point, accuracy, timestamp }
}
export const reliableFix = (fix, now = Date.now()) => Boolean(fix && validLatLng(fix.point) && Number.isFinite(fix.accuracy) && fix.accuracy >= 0 && fix.accuracy <= MAX_ACCURACY_M && Number.isFinite(fix.timestamp) && fix.timestamp > 0 && fix.timestamp <= now + 1000 && now - fix.timestamp < MAX_FIX_AGE_MS)
// Do not enlarge a stop's trigger radius when GPS accuracy gets worse. Require
// the reported uncertainty circle to fit inside the configured stop radius.
export function arrivedAt(fix, stop, now = Date.now()) {
  return reliableFix(fix, now) && metres(fix.point, stop?.coords) + fix.accuracy <= stopRadius(stop)
}
export function canAdvance(fix, current, next, now = Date.now()) {
  // With overlapping stop radii, leave advancement to the walker.
  return Boolean(next && arrivedAt(fix, next, now) && !arrivedAt(fix, current, now))
}
// Local distance to the saved polyline, appropriate for short neighbourhood
// walks. This is an advisory, not routing or a claim of safe pedestrian access.
export function distanceToLine(point, line) {
  if (!validLatLng(point) || !Array.isArray(line) || line.length < 2 || !line.every(validLatLng)) return Infinity
  const cos = Math.cos(rad(point[0]))
  const xy = ([lat, lng]) => [R * rad(((lng - point[1] + 540) % 360) - 180) * cos, R * rad(lat - point[0])]
  let best = Infinity
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = xy(line[i - 1]), [bx, by] = xy(line[i])
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
    const t = len2 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}
export const offRoute = (fix, geometry, now = Date.now()) => {
  if (!reliableFix(fix, now) || geometry?.source !== 'recorded') return false
  const distance = distanceToLine(fix.point, geometry.line)
  return Number.isFinite(distance) && distance - fix.accuracy > OFF_ROUTE_M
}

// A single lifecycle for start gate and player. Discard invalid/old fixes,
// clear stale state after a timeout, and never keep a marker after revocation.
export function watchWalkLocation({ geolocation, permissions, onChange, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, timeout = MAX_FIX_AGE_MS }) {
  let active = true, watchId, timer, permission, lastTimestamp = 0
  const emit = (status, fix = null) => { if (active) onChange({ status, fix }) }
  const clear = () => { if (timer !== undefined) clearTimer(timer); timer = undefined }
  const lost = status => { clear(); emit(status) }
  const arm = delay => { clear(); timer = setTimer(() => lost('unavailable'), Math.max(0, delay)) }
  const permissionChange = () => { if (permission?.state === 'denied') lost('denied') }
  const stop = () => {
    active = false; clear()
    if (watchId !== undefined) geolocation?.clearWatch(watchId)
    permission?.removeEventListener?.('change', permissionChange)
  }
  if (!geolocation?.watchPosition) { emit('unavailable'); return stop }
  emit('pending'); arm(timeout)
  try {
    watchId = geolocation.watchPosition(position => {
      if (!active || permission?.state === 'denied') return
      const fix = readFix(position, now())
      if (!fix) { lost('unavailable'); return }
      // Duplicate/older callbacks may be cached or arrive out of order.
      if (fix.timestamp <= lastTimestamp) return
      lastTimestamp = fix.timestamp
      emit(fix.accuracy <= MAX_ACCURACY_M ? 'ok' : 'weak', fix)
      arm(MAX_FIX_AGE_MS - (now() - fix.timestamp))
    }, error => { if (active) lost(error?.code === 1 ? 'denied' : 'unavailable') }, { enableHighAccuracy: true, maximumAge: 5000, timeout })
  } catch { lost('unavailable') }
  if (permissions?.query) Promise.resolve().then(() => permissions.query({ name: 'geolocation' })).then(result => {
    if (!active) return
    permission = result; permission?.addEventListener?.('change', permissionChange); permissionChange()
  }).catch(() => {})
  return stop
}
