// Local recovery is not authentication. The server remains the authority on
// ownership, consent, device binding and completion once connectivity returns.
import { validVersion, validPoint } from './download-store.js'
import { readOutbox } from './walk-outbox.js'

const KEY = 'nob.offlineResume.v1'
const tokenClaims = token => {
  try {
    const parts = token.split('.')
    if (parts.length !== 3) return null
    return JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
  } catch { return null }
}
const validId = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)

export function loginBinding(storage, now = Date.now()) {
  try {
    const a = tokenClaims(storage.getItem('nob.access')), r = tokenClaims(storage.getItem('nob.refresh'))
    const device = storage.getItem('nob.device')
    if (!a || !r || a.type !== 'access' || r.type !== 'refresh' || a.role !== 'user'
      || !validId(a.sub) || !validId(a.sid) || a.sub !== r.sub || a.sid !== r.sid
      || !validId(device) || !Number.isFinite(r.exp) || r.exp * 1000 <= now) return null
    return { owner: a.sub, login: a.sid, device }
  } catch { return null }
}
export const sameBinding = (a, b) => Boolean(a && b && a.owner === b.owner && a.login === b.login && a.device === b.device)
const safeText = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : ''

function validPackage(pkg, record) {
  return Boolean(pkg && validId(record.sessionId) && pkg.sessionId === record.sessionId
    && validVersion(record.contentVersion) && pkg.sessionVersion === record.contentVersion
    && pkg.contentVersion === record.contentVersion && Number.isInteger(pkg.stops_visited)
    && pkg.stops_visited >= 0 && Array.isArray(pkg.stops) && pkg.stops.length > 0
    && pkg.stops_visited <= pkg.stops.length && new Set(pkg.stops.map(s => s?.id)).size === pkg.stops.length
    && pkg.stops.every(s => s && validId(s.id) && typeof s.n === 'string'
      && Array.isArray(s.coords) && validPoint([s.coords[1], s.coords[0]])
      && typeof s.audioUrl === 'string' && s.audioUrl.length > 0))
}

// Write only following a successful online session authorization. No raw
// token, user profile, GPS history or purchase information is copied here.
export function rememberResume(storage, owner, walk, pkg, now = Date.now()) {
  const binding = loginBinding(storage, now)
  if (!binding || binding.owner !== owner || !validId(walk?.id) || !safeText(walk.t, 200)) return false
  const record = { ...binding, walk: { id: walk.id, t: safeText(walk.t, 200),
    distance: safeText(walk.distance, 32), duration: safeText(walk.duration, 32) },
    sessionId: pkg?.sessionId, contentVersion: pkg?.contentVersion }
  if (!validPackage(pkg, record)) return false
  try { storage.setItem(KEY, JSON.stringify(record)); return true } catch { return false }
}

export function readResume(storage, now = Date.now()) {
  try {
    const record = JSON.parse(storage.getItem(KEY) || 'null')
    if (!sameBinding(record, loginBinding(storage, now)) || !validId(record.walk?.id)
      || !safeText(record.walk.t, 200)) return null
    const pkg = JSON.parse(storage.getItem('nob.pkg.' + record.owner + '.' + record.walk.id) || 'null')
    if (!validPackage(pkg, record)) return null
    const pending = readOutbox(storage, record.owner)
    if (pending && (pending.tourId !== record.walk.id || pending.sessionId !== record.sessionId
      || pending.contentVersion !== record.contentVersion)) return null
    return { ...record, completed: Boolean(pending?.completed) }
  } catch { return null }
}

export function forgetResume(storage, owner = null, tourId = null) {
  try {
    const r = JSON.parse(storage.getItem(KEY) || 'null')
    if ((!owner || r?.owner === owner) && (!tourId || r?.walk?.id === tourId)) storage.removeItem(KEY)
  } catch {}
}
