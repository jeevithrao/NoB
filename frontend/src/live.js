// Live-data layer. Without VITE_API_URL the app runs exactly as the original prototype (hardcoded data.js).
// With it, `hydrate*` fetch from the API and swap the contents of the SAME arrays the screens already import,
// so the screen code stays almost untouched. Screens re-render because App bumps a version after each hydrate.
import { createApi, formatPrice } from './api'
import { forgetResume, loginBinding, sameBinding } from './offline-recovery.js'
import { scopedAudioKey, commitDownload } from './download-store.js'
import { readOutbox, appendOutbox, drainOutbox, checkSession } from './walk-outbox.js'
import { walks, neighbourhoods, passportSlots, bookingsData, notificationsData, reviews } from './data'

export const LIVE = Boolean(import.meta.env.VITE_API_URL)
const endedListeners = new Set()
export const api = LIVE
  ? createApi({ baseUrl: import.meta.env.VITE_API_URL, onSessionEnded: r => endedListeners.forEach(f => f(r)) })
  : null
export const onSessionEnded = f => { endedListeners.add(f); return () => endedListeners.delete(f) }

const BGS = ['#A28D6E', '#2E2520', '#B8A898']
const swap = (arr, next) => { arr.splice(0, arr.length, ...next) }
const stars = n => (n == null ? '' : '★'.repeat(Math.round(n)) + '☆'.repeat(5 - Math.round(n)))
const slugOf = name => name.toLowerCase().replace(/\s+/g, '-')

export function friendlyError(e, fallback = 'Something went wrong. Please try again.') {
  if (e && e.fields && Object.keys(e.fields).length) return Object.values(e.fields)[0]
  if (e && e.message && e.status) return e.message
  if (e && e.nob) return e.message
  if (e instanceof TypeError) return "Can't reach the server. Check your connection and try again."
  return fallback
}

export function ago(iso) {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 90) return 'Just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  if (s < 172800) return 'Yesterday'
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}
const dayLabel = iso => new Date(iso).toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' })

export function toWalk(t, d = {}, i = 0) {
  const x = { ...t, ...d }
  const hood = x.neighbourhood || {}
  return {
    id: x.id, icon: hood.emoji, t: x.name, tag: hood.name, neighbourhood: hood.slug,
    meta: [x.distance_km!=null?x.distance_km+" km":null,x.duration_min!=null?x.duration_min+" min":null].filter(Boolean).join(" · "), bg: BGS[i % BGS.length],
    price: formatPrice(x.price_paise), pricePaise: x.price_paise, free: x.is_free,
    stars: stars(x.avg_rating), rating: x.avg_rating == null ? 'New' : Number(x.avg_rating).toFixed(1),
    reviewCount: x.rating_count || 0,
    distance: x.distance_km==null?"":x.distance_km+" km", duration: x.duration_min==null?"":x.duration_min+" min",
    previewOnly: x.coming_soon===true && x.is_published!==true, overview:x.description||"", recommendedWindows:x.recommended_windows||[], timingNote:x.timing_note||"",
    start: x.start_point || '', theme: x.theme || '', desc: x.description || '',
    stops: (x.stops_preview || []).map(s => ({ e: s.icon, n: s.name, d: s.blurb })),
    difficulty: x.difficulty || '', language: (x.languages || []).join(' · '),
    included: x.includes || [], tags: x.tags || [],
    sample: x.preview_audio_title ? { title: x.preview_audio_title, stop: 2 } : null, sampleUrl: x.preview_audio_url || null,
    status: x.status, purchaseId: x.purchase_id || null, featured: !!x.is_featured,
  }
}

// Public catalogue: walks (with detail), neighbourhoods, recent reviews. Safe to call signed out.
export async function hydrateCatalog() {
  const [list, hoods, recent] = await Promise.all([api.tours.list(), api.neighbourhoods.list({ includeEmpty: true }), api.reviews.recent({ limit: 20 })])
  const details = await Promise.all(list.map(t => api.tours.detail(t.id).catch(() => ({}))))
  swap(walks, list.map((t, i) => toWalk(t, details[i], i)))
  swap(neighbourhoods, hoods.map((n, i) => ({
    slug: n.slug, name: n.name, emoji: n.emoji, bg: BGS[i % 2 ? 1 : 0],
    tagline: `${n.tagline || n.city} · ${n.tour_count} walk${n.tour_count === 1 ? '' : 's'} available`, description: n.description || '',
  })))
  const byId = Object.fromEntries(walks.map(w => [w.id, w]))
  swap(reviews, recent.map((r, i) => ({
    id: r.id, walkId: r.tour_id, name: r.user_name, tour: byId[r.tour_id] ? byId[r.tour_id].t : r.tour_name,
    stars: stars(r.rating), text: r.content || '', color: BGS[i % BGS.length],
  })).filter(r => r.text))
}

export const profile = { user: null, stats: null, offlineRecovery: null }

// Per-user data: bookings, passport, notifications, profile + stats. Requires a signed-in user.
export async function hydrateUser() {
  const [up, past, pass, notes, me, stats] = await Promise.all([
    api.purchases.bookings('upcoming'), api.purchases.bookings('past'), api.me.passport(), api.notifications.list(), api.me.profile(), api.me.stats(),
  ])
  const row = (b, i) => ({
    id: b.purchase_id, ref: b.booking_ref, tourId: b.tour.id, walkName: b.tour.name, neighbourhood: b.tour.neighbourhood.name,
    price: formatPrice(b.amount_paise), icon: b.tour.neighbourhood.emoji, bg: BGS[i % BGS.length],
    walkStatus: b.walk_status, canRefund: b.can_refund, deviceStatus: b.device_status, rebindAvailableAt: b.rebind_available_at,
    walkedOn: b.completed_at ? dayLabel(b.completed_at) : '', reviewed: b.my_rating != null,
  })
  const upcoming = await Promise.all(up.map(async (b,i)=>{
    const item=row(b,i)
    if(!walks.some(w=>w.id===item.tourId)){
      try { item.walk=toWalk(await api.tours.detail(item.tourId),{},i) } catch {}
    }
    return item
  }))
  swap(bookingsData.upcoming, upcoming)
  swap(bookingsData.past, past.map(row))
  swap(passportSlots, pass.stamps.map(s => ({
    slug: s.neighbourhood.slug, name: s.neighbourhood.name, emoji: s.emoji || s.neighbourhood.emoji, collected: s.stamped,
    walkName: s.walk_name || '', date: s.stamped_at ? new Date(s.stamped_at).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' }) : '',
  })))
  swap(notificationsData, notes.items.map(n => ({
    id: n.id, type: n.type, icon: '', title: n.title, subtitle: n.subtitle, time: ago(n.created_at),
    today: Date.now() - new Date(n.created_at).getTime() < 86400000, unread: !n.is_read,
  })))
  profile.user = me
  profile.stats = stats
}

export function clearUserData() {
  swap(bookingsData.upcoming, []); swap(bookingsData.past, []); swap(passportSlots, []); swap(notificationsData, [])
  profile.user = null; profile.stats = null; profile.offlineRecovery = null
  if (LIVE) forgetResume(localStorage)
}

export function downloadJson(data, name) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a'); a.href = url; a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
export { slugOf }


// In live mode never show the prototype's demo rows, even for a moment.
if (LIVE) {
  ;[walks, neighbourhoods, passportSlots, reviews, notificationsData, bookingsData.upcoming, bookingsData.past].forEach(a => { a.length = 0 })
}

export const uid = () => (globalThis.crypto && crypto.randomUUID ? crypto.randomUUID() : 'e' + Date.now() + Math.random().toString(16).slice(2))
export const lastWalk = { summary: null }

// Download every stop's audio once, keep it in the Cache API (keyed WITHOUT the signature so a later,
// freshly signed URL still hits it) and hand back playable blob URLs. This fixes two things at once:
// signed URLs expire after an hour but a walk can run longer, and the walk works with no signal.
export const releaseAudio = audio => Object.values(audio || {}).forEach(url => URL.revokeObjectURL(url))
export async function prepareAudio(stops, onProgress = () => {}, { owner, tourId, contentVersion, cacheOnly = false } = {}) {
  const store = typeof caches !== 'undefined' ? await caches.open('nob-audio-v1').catch(() => null) : null
  if (!store && contentVersion != null) throw Object.assign(new Error('Offline audio storage is unavailable. Free some space or use a supported browser.'), { nob: true })
  const out = {}
  let done = 0
  try {
    for (const s of stops) {
      const url = api.mediaUrl(s.audioUrl)
      const key = scopedAudioKey(url, owner, tourId, contentVersion)
      let res = store ? await store.match(key) : null
      if (!res) {
        if (cacheOnly) throw Object.assign(new Error('The saved audio is missing. Reconnect to download this walk again.'), { nob: true })
        let net
        try { net = await fetch(url) } catch (e) { throw Object.assign(new Error(`Can't download the audio for "${s.n}". Check your connection and try again.`), { nob: true, network: true }) }
        if (!net.ok) throw Object.assign(new Error(net.status === 404
          ? `The audio for "${s.n}" is missing on the server. Ask the team to generate the walk audio.`
          : `The audio for "${s.n}" could not be downloaded (error ${net.status}).`), { nob: true })
        if (store) await store.put(key, net.clone())
        res = net
      }
      const blob = await res.blob()
      if (!blob.size) throw Object.assign(new Error('An audio file is empty. Download the walk again.'), { nob: true })
      out[s.id] = URL.createObjectURL(blob)
      onProgress(++done, stops.length)
    }
    return out
  } catch (e) { releaseAudio(out); throw e }
}

// Google Identity Services, loaded on demand (only when VITE_GOOGLE_CLIENT_ID is set).
let gsi = null
export const GOOGLE_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || ''
export function loadGoogle() {
  if (window.google && window.google.accounts) return Promise.resolve(window.google)
  if (!gsi) {
    gsi = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://accounts.google.com/gsi/client'; s.async = true
      s.onload = () => resolve(window.google); s.onerror = () => { gsi = null; reject(new Error('google script')) }
      document.head.appendChild(s)
    })
  }
  return gsi
}

// ---- Razorpay Checkout (web) ----
let rzpScript = null
export function loadRazorpay() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay)
  if (!rzpScript) {
    rzpScript = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = 'https://checkout.razorpay.com/v1/checkout.js'; s.async = true
      s.onload = () => resolve(window.Razorpay)
      s.onerror = () => { rzpScript = null; reject(new Error('checkout script')) }
      document.head.appendChild(s)
    })
  }
  return rzpScript
}

// Opens Razorpay Checkout for an order the backend created. Resolves with the three values the backend needs to
// verify the payment; rejects with { dismissed: true } if the user closes the window, or { failed: true, message }.
export async function openCheckout(cfg, prefill = {}) {
  const Razorpay = await loadRazorpay()
  return new Promise((resolve, reject) => {
    const rzp = new Razorpay({
      key: cfg.key_id, order_id: cfg.order_id, amount: cfg.amount, currency: cfg.currency, name: cfg.name,
      description: prefill.description || 'Audio walk',
      prefill: { name: prefill.name || '', email: prefill.email || '' },
      theme: { color: '#8B4A2B' },
      handler: r => resolve({ razorpay_order_id: r.razorpay_order_id, razorpay_payment_id: r.razorpay_payment_id, razorpay_signature: r.razorpay_signature }),
      modal: { ondismiss: () => reject({ dismissed: true }) },
    })
    rzp.on('payment.failed', r => reject({ failed: true, message: (r && r.error && r.error.description) || 'The payment failed.' }))
    rzp.open()
  })
}


// ───────── offline walks ─────────
// First online start caches the walk package; after that a walk can start with no signal.
// Events and completion are kept in localStorage and sent when the connection returns.
const PKG = 'nob.pkg.'
const lsGet = k => { try { return JSON.parse(localStorage.getItem(k)) } catch { return null } }
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)) } catch {} }
const pkgKey = id => PKG + (profile.user?.id || 'anon') + '.' + id
export const savePackage = (tourId, candidate, session, owner = profile.user?.id) => {
  if (!owner || profile.user?.id !== owner) throw Object.assign(new Error('Sign in again before saving a walk.'), { nob: true })
  return commitDownload(localStorage, pkgKey(tourId), candidate, session)
}
export const loadPackage = tourId => lsGet(pkgKey(tourId))
export const dropPackage = async tourId => {
  const owner = profile.user?.id, pkg = loadPackage(tourId)
  lsSet(pkgKey(tourId), null)
  if (owner) forgetResume(localStorage, owner, tourId)
  // Versioned keys belong to a specific walker, tour and content version.
  // Legacy URL-only cache entries may be shared: do not delete them here.
  if (owner && pkg?.contentVersion != null) {
    try { const c = await caches.open('nob-audio-v1'); for (const st of pkg.stops) await c.delete(scopedAudioKey(api.mediaUrl(st.audioUrl), owner, tourId, pkg.contentVersion)) } catch {}
  }
}
export const isNetworkError = e => !!e && !e.status && (e instanceof TypeError || e.network === true)

export const getPending = () => readOutbox(localStorage, profile.user?.id)
export function addPending(tourId, sessionId, events, completed = false, contentVersion = null, owner = profile.user?.id) {
  if (!owner || profile.user?.id !== owner || (profile.offlineRecovery && !sameBinding(profile.offlineRecovery, loginBinding(localStorage)))) throw Object.assign(new Error('Account changed; progress is retained for the original walker.'), {nob:true})
  return appendOutbox(localStorage, owner, {tourId,sessionId,contentVersion}, events, completed)
}

// One in-flight drain per account; retain the durable record on every error.
const syncing = new Map()
export function syncPending() {
  const owner = profile.user?.id
  if (!LIVE || !owner || !api.isSignedIn()) return Promise.resolve(null)
  if (syncing.has(owner)) return syncing.get(owner)
  const recovery = profile.offlineRecovery
  const isCurrent = () => profile.user?.id===owner && api.isSignedIn()
    && (!recovery || sameBinding(recovery, loginBinding(localStorage)))
  const run = async () => {
    if (!navigator.onLine) throw Object.assign(new Error('Offline; progress is saved.'), { network: true, nob: true })
    if (recovery) {
      // Never trust decoded JWT claims or local state as server authorization.
      if (!isCurrent()) throw Object.assign(new Error('Sign in again to sync your saved progress.'), { nob: true })
      const me = await api.me.profile()
      if (!isCurrent() || me.id !== owner || me.consent_required) throw Object.assign(new Error('Reconnect and sign in or accept the current terms before syncing.'), { nob: true })
      const pending = readOutbox(localStorage, owner)
      if (!pending) return null
      if (pending.tourId !== recovery.walk.id || pending.sessionId !== recovery.sessionId || pending.contentVersion !== recovery.contentVersion) throw Object.assign(new Error('Saved progress no longer matches the authorized walk. Contact support.'), { nob: true })
      const summary = await api.sessions.summary(pending.sessionId)
      if (summary.session_id !== pending.sessionId || summary.tour_id !== pending.tourId || (summary.completed && (!pending.completed || pending.events.length))) throw Object.assign(new Error('The authorized walk has changed. Progress remains saved.'), { nob: true })
      if (!summary.completed) {
        // Revalidate ownership and the server-pinned manifest without starting
        // a new session or downloading any signed media.
        const authorized = await api.tours.package(pending.tourId)
        if (authorized.tour_id !== pending.tourId || authorized.content_version !== pending.contentVersion) throw Object.assign(new Error('The authorized walk version has changed. Progress remains saved.'), { nob: true })
      }
      if (!isCurrent()) throw Object.assign(new Error('Account changed; saved progress was retained.'), { nob: true })
    }
    return drainOutbox({
      storage:localStorage,owner,isCurrent,
      start:(id,version)=>api.sessions.start(id,version),
      send:(sid,events)=>api.sessions.sendEvents(sid,events.map(e=>({...e,at:new Date(e.at)}))),
      complete:sid=>api.sessions.complete(sid),summary:sid=>api.sessions.summary(sid),
      onProgress:(p,session)=>{
        const pkg=loadPackage(p.tourId)
        if(pkg && pkg.sessionId===p.sessionId)savePackage(p.tourId,{...pkg,sessionVersion:session.content_version??null},session,owner)
      },
      onComplete:async(p,result)=>{
        const pkg=loadPackage(p.tourId)
        if(pkg?.sessionId===p.sessionId)await dropPackage(p.tourId)
        if(profile.user?.id===owner)lastWalk.summary=result
      },
    })
  }
  // Web Locks serializes drains across tabs where supported. Appends are synchronous
  // localStorage updates; simultaneous writers in different tabs remain unsupported.
  const task=(globalThis.navigator?.locks ? navigator.locks.request('nob-sync-'+owner,run) : run()).finally(()=>syncing.delete(owner))
  syncing.set(owner,task)
  return task
}

// ───────── walking routes ─────────
// Streets, not straight lines: ask the public OSM foot router for the path through the given points.
// Tour routes are cached on the phone (so they also show offline); on any failure the caller keeps the straight line.
const ROUTER = import.meta.env.VITE_ROUTER_URL || 'https://routing.openstreetmap.de/routed-foot/route/v1/foot'
const routeMem = new Map()
export async function walkRoute(points, { persist = false } = {}) {
  if (points.length < 2) return null
  const key = points.map(([a, b]) => a.toFixed(5) + ',' + b.toFixed(5)).join(';')
  if (routeMem.has(key)) return routeMem.get(key)
  if (persist) { const c = lsGet('nob.route.' + key); if (c) { routeMem.set(key, c); return c } }
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 9000)
  try {
    const r = await fetch(`${ROUTER}/${points.map(([a, b]) => `${b},${a}`).join(';')}?overview=full&geometries=geojson`, { signal: ctl.signal })
    if (!r.ok) return null
    const j = await r.json()
    const rt = j.routes && j.routes[0]
    if (!rt) return null
    const out = { line: rt.geometry.coordinates.map(([lng, lat]) => [lat, lng]), distance: rt.distance }
    routeMem.set(key, out)
    if (persist) lsSet('nob.route.' + key, out)
    return out
  } catch { return null } finally { clearTimeout(timer) }
}
