import { metres, validLatLng } from './gps-navigation.js'

// A routing provider response is only an estimated way to the starting point;
// it is never saved as a verified tour or used to replace recorded geometry.
export function readWalkingEstimate(payload, points) {
  if (!Array.isArray(points) || points.length < 2 || !points.every(validLatLng) || payload?.code !== 'Ok') return null
  const route = payload.routes?.[0]
  if (!route || !Number.isFinite(route.distance) || route.distance < 0 || route.geometry?.type !== 'LineString') return null
  const coords = route.geometry.coordinates
  if (!Array.isArray(coords) || coords.length < 2 || coords.length > 10000 || !coords.every(p => Array.isArray(p) && p.length === 2 && validLatLng([p[1], p[0]]))) return null
  const line = coords.map(([lng, lat]) => [lat, lng])
  // Reject degenerate or far-snapped results and obviously invalid distance.
  if (metres(line[0], points[0]) > 100 || metres(line.at(-1), points.at(-1)) > 100 || !line.some(p => p[0] !== line[0][0] || p[1] !== line[0][1])) return null
  if (route.distance <= 0 || route.distance + 200 < metres(points[0], points.at(-1))) return null
  return { line, distance: route.distance }
}

export async function requestWalkingEstimate(points, { router, signal, fetcher = fetch } = {}) {
  if (!router || signal?.aborted || !Array.isArray(points) || points.length < 2 || !points.every(validLatLng)) return null
  const ctrl = new AbortController()
  const abort = () => ctrl.abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timer = setTimeout(abort, 9000)
  try {
    if (signal?.aborted) return null
    const url = `${router.replace(/\/+$/, '')}/${points.map(([lat, lng]) => `${lng},${lat}`).join(';')}?overview=full&geometries=geojson`
    const response = await fetcher(url, { signal: ctrl.signal, cache: 'no-store', referrerPolicy: 'no-referrer' })
    if (!response.ok || ctrl.signal.aborted) return null
    const data = await response.json()
    return ctrl.signal.aborted ? null : readWalkingEstimate(data, points)
  } catch { return null }
  finally { clearTimeout(timer); signal?.removeEventListener('abort', abort) }
}
