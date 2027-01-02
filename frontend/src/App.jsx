import { useState, useEffect, useRef, useLayoutEffect, useId, Fragment } from 'react'
import L from 'leaflet'
import { normalizeDownload, pickDownload, stageDownload, mapGeometry } from './download-store.js'
import { checkSession } from './walk-outbox.js'
import { getOfflineMap } from './offline-map-store.js'
import OfflineMapSettings from './OfflineMapSettings.jsx'
import AudioWaveform from './AudioWaveform.jsx'
import StampMark from './StampMark.jsx'
import PassportStampFace from './PassportStampFace.jsx'
import StampCelebration from './StampCelebration.jsx'
import { shouldCelebrateStamp } from './stamp-celebration.js'
import QuestPanel, {useQuestProgress, QuestStamp} from './QuestPanel.jsx'
import {PartyLobby, PartyStatus} from './PartyWalk.jsx'
import AchievementPostcard from './AchievementPostcard.jsx'
import MyQuestPhotos from './MyQuestPhotos.jsx'
import QuestPassport from './QuestPassport.jsx'
import { afterSplash, afterIntro } from './entry-flow.js'
import { INTRO_PAGES } from './intro-pages.js'
import { distanceMeters } from '../../shared/geo.ts'
import { routeDirectionMarkers } from './route-directions.js'
import { purchaseLabel, walkEntryAction } from './walk-entry.js'
import 'leaflet/dist/leaflet.css'
import { walks, neighbourhoods, passportSlots, bookingsData, notificationsData, reviews } from './data'
import { BETA_WALKS, betaProfile, betaWalks, betaNeighbourhoods, betaReviews, featuredWalks } from './beta-catalog.js'
import { REMOTE, WIKI, LOCAL_PHOTO_CREDITS, localPhoto, wikiImage, altFor } from './images'
import { LIVE, api, profile, toWalk, hydrateCatalog, hydrateUser, clearUserData, onSessionEnded, friendlyError, downloadJson, uid, lastWalk, prepareAudio, releaseAudio, savePackage, loadPackage, walkRoute, addPending, queueOfflineQuest, syncPending, getPending, isNetworkError, GOOGLE_ID, loadGoogle, openCheckout } from './live'
import { User, Search, Bell, Home as HomeIcon, Compass, Settings as SettingsIcon, ArrowLeft, Eye, EyeOff, MapPin, Smartphone, CreditCard, Star, X, Lock, Play, Pause, Ticket, BookOpen, Download, Heart, MessageCircle, Map as MapIcon, CheckCircle2, Pencil, Trash2, FileText, Wallet, Mail, Info, LogOut, BarChart3, ChevronLeft, ChevronRight, WifiOff, Footprints, Languages, Activity, RotateCcw, RotateCw, Crosshair, Maximize2, Minimize2 } from 'lucide-react'
const Ic = ({ i: I, size = 18 }) => <I size={size} strokeWidth={1.8} aria-hidden="true" />

/* ───────── helpers ───────── */
const cx = (...a) => a.filter(Boolean).join(' ')
const BrandLogo = ({ className }) => <img className={className} src={`${import.meta.env.BASE_URL}brand/footnotes-wordmark.png`} alt="Footnotes of Bangalore" width="1774" height="886" />
const mono = { fontFamily: 'var(--font-ui)' }

// Keyboard-operable "button" for elements that stay <div>/<span> for styling reasons (Enter / Space activate it)
const press = (fn, label) => ({
  role: 'button', tabIndex: 0, 'aria-label': label, onClick: fn,
  onKeyDown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(e) } },
})

// online / offline status (navigator.onLine + browser events); `retry` increments each time the network comes back
function useOnline() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const on = () => { setOnline(true); setRetry(r => r + 1) }
    const off = () => setOnline(false)
    window.addEventListener('online', on); window.addEventListener('offline', off)
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off) }
  }, [])
  return { online, retry }
}

function useReducedMotion() {
  const q = '(prefers-reduced-motion: reduce)'
  const [r, setR] = useState(() => typeof window !== 'undefined' && window.matchMedia && window.matchMedia(q).matches)
  useEffect(() => {
    if (!window.matchMedia) return
    const m = window.matchMedia(q), f = () => setR(m.matches)
    m.addEventListener('change', f); return () => m.removeEventListener('change', f)
  }, [])
  return r
}

// Modal behaviour: move focus in, keep Tab inside, Escape closes, hand focus back to what opened it
function useDialog(ref, active, onClose) {
  useEffect(() => {
    if (!active || !ref.current) return
    const node = ref.current
    const prev = document.activeElement
    const items = () => [...node.querySelectorAll('button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])')]
    ;(items()[0] || node).focus({ preventScroll: true })
    const onKey = e => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose && onClose(); return }
      if (e.key !== 'Tab') return
      const f = items()
      if (!f.length) { e.preventDefault(); return }
      const a = f[0], z = f[f.length - 1], cur = document.activeElement, inside = node.contains(cur)
      if (e.shiftKey && (cur === a || !inside)) { e.preventDefault(); z.focus() }
      else if (!e.shiftKey && (cur === z || !inside)) { e.preventDefault(); a.focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('keydown', onKey); if (prev && prev.focus && document.contains(prev)) prev.focus({ preventScroll: true }) }
  }, [active])
}

// Shows the place photo (own file → pasted URL → Wikipedia); falls back to `fallback` (the emoji tile)
function Photo({ slug, n = 0, fallback = null, shade = false, alt, managed, managedOnly = false, eager = false }) {
  const { retry } = useOnline()
  const [srcs, setSrcs] = useState([])
  const [i, setI] = useState(0)
  const [done, setDone] = useState(false)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let live = true
    const key = n ? `${slug}-${n}` : slug
    setI(0); setLoaded(false); setDone(false)
    if (managed) { setSrcs([managed, ...(managedOnly ? [] : [localPhoto(slug, n)])]); setDone(true); return () => { live = false } }
    setSrcs([localPhoto(slug, n), ...(REMOTE[key] ? [REMOTE[key]] : [])])
    const title = n === 0 && LOCAL_PHOTO_CREDITS[slug] ? null : (WIKI[slug] || [])[n]
    if (title) wikiImage(title).then(u => { if (!live) return; if (u) setSrcs(s => [...s, u.big, u.small]); setDone(true) })
    else setDone(true)
    return () => { live = false }
  }, [slug, n, retry, managed, managedOnly])
  const exhausted = i >= srcs.length
  if (exhausted && done) return fallback
  return (
    <>
      {!loaded && <div className="photo-skel" aria-hidden="true" />}
      {!exhausted && <img key={srcs[i]} className={cx('photo', loaded && 'loaded')} src={srcs[i]} alt={alt ?? altFor(slug, n)} loading={eager ? "eager" : "lazy"} decoding="async" fetchPriority={eager ? "high" : "auto"} referrerPolicy="no-referrer" onLoad={() => setLoaded(true)} onError={() => setI(x => x + 1)} />}
      {shade && <div className="photo-shade" />}
    </>
  )
}

// A shared photographic header that fades into the screen/sheet surface.
function PhotoHero({ variant, slug, bg, fallback, scroll = 0, onBack, close = false, managed, photoAlt }) {
  const reduced = useReducedMotion()
  return (
    <div className={cx('editorial-hero', variant + '-hero-wrap')} style={{ backgroundColor: bg }}>
      <div className="editorial-hero-image" style={{ transform: reduced ? 'none' : `translateY(${Math.min(24, scroll * .16)}px)` }}>
        <Photo slug={slug} managed={managed} eager alt={photoAlt} fallback={<span className="editorial-hero-fallback" aria-hidden="true">{fallback}</span>} />
      </div>
      <div className="editorial-hero-fade" aria-hidden="true" />
      <button type="button" className={cx('editorial-hero-back', close ? 'sheetclose' : variant + '-back')} aria-label={close ? 'Close' : 'Back'} onClick={onBack}>
        <Ic i={close ? X : ArrowLeft} size={20} />
      </button>
    </div>
  )
}

function RecommendedTimes({ walk }) {
  if (!walk.recommendedWindows?.length && !walk.timingNote) return null
  return (
    <section className="recommended-times" aria-label="Recommended walking times">
      <h2>Recommended walking times</h2>
      <div className="time-windows">{(walk.recommendedWindows || []).map((time, i) => (
        <div className="time-window" key={i}><strong>{time}</strong></div>
      ))}</div>
      <p>{walk.timingNote}</p>
    </section>
  )
}

const TABS = [
  ['home', 'Home', HomeIcon],
  ['explore', 'Explore', Compass],
  ['bookings', 'Bookings', Ticket],
  ['passport', 'Passport', BookOpen],
  ['profile', 'Profile', User],
]
const TabBar = ({ active, go }) => (
  <nav className="tabbar" aria-label="Main">
    {TABS.map(([id, label, I]) => (
      <button key={id} type="button" className={cx('tab-item', active === id && 'active')} aria-current={active === id ? 'page' : undefined} onClick={() => active !== id && go(id)}>
        <I size={22} strokeWidth={active === id ? 2.2 : 1.8} aria-hidden="true" />
        <span>{label}</span>
      </button>
    ))}
  </nav>
)

// `tab` = which bottom tab is active; omit it on screens that must not show the tab bar
const OfflineBar = () => {
  const { online } = useOnline()
  const barRef = useRef(null)
  useLayoutEffect(() => {
    const bar = barRef.current
    if (!bar || !bar.parentElement) return
    const phone = bar.parentElement
    if (online) { phone.style.removeProperty('--offline-notice-height'); return }
    const measure = () => phone.style.setProperty('--offline-notice-height', bar.offsetHeight + 'px')
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(bar)
    return () => { observer?.disconnect(); phone.style.removeProperty('--offline-notice-height') }
  }, [online])
  return (
    <div ref={barRef} className={cx('offline-bar', !online && 'show')} role="status" aria-hidden={online}>
      {!online && <><WifiOff size={14} aria-hidden="true" /> You're offline. Photos and map tiles may not load until you're back online.</>}
    </div>
  )
}

const Phone = ({ caption, children, overlay, tab, go }) => (
  <div className="phone-col page-entering">
    <div className={cx('phone', tab && 'has-tabs')}>
      <div className="notch" aria-hidden="true" />
      <OfflineBar />
      {children}
      {tab && <TabBar active={tab} go={go} />}
      {overlay}
    </div>
    <div className="caption">{caption}</div>
  </div>
)

const Reviews = ({ list }) =>
  list.map(r => (
    <div className="rcard" key={r.id || r.name}>
      <div className="rheader">
        <div className="ravatar" style={{ background: r.color }}>{r.name[0]}</div>
        <div><div className="rname">{r.name}</div><div className="rtour">{r.tour}</div></div>
      </div>
      <div className="rstars" role="img" aria-label={`${(r.stars.match(/★/g) || []).length} out of 5 stars`}>{r.stars}</div>
      <div className="rtext">{r.text}</div>
    </div>
  ))

// Label + input pair wired with htmlFor/id. `children` (optional) is a render function that receives the id.
function Field({ label, type = 'text', placeholder, autoComplete, children, ...rest }) {
  const id = useId()
  return (
    <div className="field-wrap">
      <label className="field-label" htmlFor={id}>{label}</label>
      {children ? children(id) : <input id={id} className="field" type={type} placeholder={placeholder} autoComplete={autoComplete} {...rest} />}
    </div>
  )
}

function PwField({ id, placeholder, autoComplete, ...rest }) {
  const [show, setShow] = useState(false)
  return (
    <div className="pw-wrap">
      <input id={id} className="field" type={show ? 'text' : 'password'} placeholder={placeholder} autoComplete={autoComplete} {...rest} />
      <button className="pw-toggle" type="button" aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} onClick={() => setShow(s => !s)}>{show ? <Ic i={EyeOff} /> : <Ic i={Eye} />}</button>
    </div>
  )
}

/* ───────── SPLASH ───────── */
function Splash({ ready, onContinue }) {
  const [started, setStarted] = useState(false)
  const [elapsed, setElapsed] = useState(false)
  const [cycle, setCycle] = useState(0)
  const [replay, setReplay] = useState(false)
  useEffect(() => {
    setStarted(false)
    setElapsed(false)
    let frame2
    const frame1 = requestAnimationFrame(() => { frame2 = requestAnimationFrame(() => setStarted(true)) })
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timer = setTimeout(() => setElapsed(true), reduced ? 250 : 3200)
    return () => { cancelAnimationFrame(frame1); cancelAnimationFrame(frame2); clearTimeout(timer) }
  }, [cycle])
  useEffect(() => {
    if (ready && elapsed) onContinue(replay)
  }, [ready, elapsed, replay, onContinue])
  const progress = started ? (ready ? 100 : 82) : 0
  // Reset the elapsed flag in the click handler too, before the next effect.
  const restart = () => { setElapsed(false); setStarted(false); setReplay(true); setCycle(k => k + 1) }
  return (
    <Phone caption="Welcome">
      <div className="screen">
        <div className="ob-splash">
          <div className="brand-intro" key={cycle} role="img" aria-label="Footnotes of Bangalore">
            {['initial', 'left-step', 'right-step', 'letters', 'subtitle'].map(part =>
              <img key={part} className={`brand-intro-layer brand-intro-${part}`}
                src={`${import.meta.env.BASE_URL}brand/footnotes-wordmark.png`} alt="" width="1774" height="886" aria-hidden="true" />
            )}
            <img className="brand-intro-final" src={`${import.meta.env.BASE_URL}brand/footnotes-wordmark.png`} alt="" width="1774" height="886" aria-hidden="true" />
          </div>
          <div className="ob-loadbar-wrap" aria-hidden="true">
            <div className="ob-loadbar-track">
              <div className="ob-loadbar-fill" style={{ width: progress + '%', transition: started ? 'width 2.5s cubic-bezier(.3,.1,.2,1)' : 'none' }} />
            </div>
          </div>
          {!ready && <span className="sr-only" role="status">Loading walks…</span>}
          <button className="ob-replay-btn" onClick={restart}>↺ Replay intro</button>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── ABOUT ───────── */
function About({ go }) {
  const [step, setStep] = useState(0)
  const copyRef = useRef(null)
  const page = INTRO_PAGES[step]
  const last = step === INTRO_PAGES.length - 1
  const finish = () => go(afterIntro({ live: LIVE, signedIn: LIVE && api.isSignedIn() }))
  useLayoutEffect(() => {
    const copy = copyRef.current
    if (!copy) return
    copy.scrollTop = 0
    copy.focus({ preventScroll: true })
  }, [step])
  return (
    <Phone caption="About">
      <div className="screen">
        <div className="ob-about-wrap">
          <div className="ob-panel ob-panel-visible">
            <div className="ob-abouttop">
              <div className="ob-about-label">About</div>
              <button type="button" className="ob-skip-link" onClick={finish}>Skip</button>
            </div>
            <div className="ob-intro-copy" key={step} ref={copyRef} tabIndex={0}
              role="region" aria-label={`Introduction, page ${step + 1} of ${INTRO_PAGES.length}`}>
              {page.heading && <h2 className="ob-intro-heading">{page.heading}</h2>}
              <div className="ob-about-body">
                {page.paragraphs.map(paragraph => <p key={paragraph}>{paragraph}</p>)}
              </div>
            </div>
            <div className="ob-intro-footer">
              <div className="ob-dots" role="img" aria-label={`Page ${step + 1} of ${INTRO_PAGES.length}`}>
                {INTRO_PAGES.map((_, i) => <div key={i} className={cx('ob-d', step === i && 'active')} aria-hidden="true" />)}
              </div>
              <div className={cx('ob-intro-actions', step === 0 && 'single')}>
                {step > 0 && <button type="button" className="btn-ghost" onClick={() => setStep(s => Math.max(0, s - 1))}>Back</button>}
                <button type="button" className="btn-primary" onClick={last ? finish : () => setStep(s => Math.min(INTRO_PAGES.length - 1, s + 1))}>
                  {last ? 'Get started' : 'Next'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── SIGN UP / LOGIN ───────── */
const FormError = ({ msg }) => msg ? <div className="pay-error" role="alert" style={{ marginBottom: 10 }}><span>{msg}</span></div> : null

function Signup({ go, onAuthed }) {
  const [f, setF] = useState({ name: '', email: '', pw: '', pw2: '', tos: false, mkt: false })
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const set = k => e => setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const submit = async () => {
    if (!LIVE) return go('location-prime')
    if (!f.email.trim() || !f.pw) return setErr('Enter your email and a password.')
    if (f.pw.length < 8) return setErr('Your password needs at least 8 characters.')
    if (f.pw !== f.pw2) return setErr('The two passwords do not match.')
    if (!f.tos) return setErr('Please accept the Terms of Service and Privacy Policy to continue.')
    setErr(''); setBusy(true)
    try {
      await api.auth.signup({ email: f.email.trim(), password: f.pw, fullName: f.name.trim() || undefined, acceptedTerms: f.tos, marketingOptIn: f.mkt })
      await onAuthed()
      go('location-prime')
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <Phone caption="Sign up">
      <div className="screen">
        <div className="signup-hero">
          <div className="back" {...press(() => go('login'))}>← Already have an account? Sign in</div>
          <h1>Create your<br />account.</h1>
        </div>
        <div style={{ padding: '18px 18px 0', flex: 1, overflowY: 'auto' }}>
          <Field label="Full name" placeholder="Priya Sharma" autoComplete="name" value={f.name} onChange={set('name')} />
          <Field label="Email address" type="email" placeholder="priya@email.com" autoComplete="email" value={f.email} onChange={set('email')} />
          <Field label="Password">{id => <PwField id={id} placeholder="Min. 8 characters" autoComplete="new-password" value={f.pw} onChange={set('pw')} />}</Field>
          <Field label="Confirm password">{id => <PwField id={id} placeholder="Repeat password" autoComplete="new-password" value={f.pw2} onChange={set('pw2')} />}</Field>
          <div className="consent-row"><input type="checkbox" id="consentTos" checked={f.tos} onChange={set('tos')} /><label htmlFor="consentTos">I agree to the <a>Terms of Service</a> and <a>Privacy Policy</a></label></div>
          <div className="consent-row" style={{ borderTop: 'none', paddingTop: 4 }}><input type="checkbox" id="consentMarketing" checked={f.mkt} onChange={set('mkt')} /><label htmlFor="consentMarketing">Send me updates about new tours and neighbourhoods (optional)</label></div>
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 24 }}>
            <FormError msg={err} />
            <button className="btn-primary" onClick={submit} disabled={busy} aria-busy={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
            <div className="or-row"><div className="or-line" /><span className="or-label">or</span><div className="or-line" /></div>
            <GoogleBtn go={go} onAuthed={onAuthed} dest="location-prime" />
          </div>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── CONSENT: accept the current Terms and Privacy Policy ───────── */
// Shown to a signed-in user whose account has not accepted the CURRENT versions: accounts made with Google or an
// emailed code (no checkbox on that path), and everyone again after the Terms or Privacy Policy change.
function Consent({ go, next }) {
  const [v, setV] = useState(null)
  const [ok, setOk] = useState(false)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const returning = !!(profile.user && profile.user.terms_version)
  const loadVersions = () => api.legal.versions().then(setV).catch(e => setErr(friendlyError(e)))
  useEffect(() => { loadVersions() }, [])
  const submit = async () => {
    if (!ok) return setErr('Please tick the box to continue.')
    if (!v) return setErr("We're still loading the latest version. Try again in a moment.")
    setErr(''); setBusy(true)
    try {
      await api.me.acceptConsent({ termsVersion: v.terms_version, privacyVersion: v.privacy_version })
      await hydrateUser()
      go(next || 'home')
    } catch (e) {
      setErr(e && e.code === 'VERSION_MISMATCH' ? 'The Terms or Privacy Policy just changed. Please review and tick again.' : friendlyError(e))
      if (e && e.code === 'VERSION_MISMATCH') { setOk(false); loadVersions() }
    } finally { setBusy(false) }
  }
  const signOut = async () => { try { await api.auth.logout() } catch (_) {} clearUserData(); go('splash') }
  return (
    <Phone caption="Terms and Privacy">
      <div className="screen">
        <div className="signup-hero"><h1>{returning ? <>We've updated<br />our policies.</> : <>One last step<br />before you walk.</>}</h1></div>
        <div style={{ padding: '18px 18px 0', flex: 1, overflowY: 'auto' }}>
          <p style={{ fontSize: 14, lineHeight: 1.55, color: 'var(--text)' }}>
            {returning ? 'Please read the latest Terms of Service and Privacy Policy and accept them to keep buying and walking.' : 'To use your account, please read and accept our Terms of Service and Privacy Policy.'}
          </p>
          <div className="consent-row"><input type="checkbox" id="consentAccept" checked={ok} onChange={e => setOk(e.target.checked)} /><label htmlFor="consentAccept">I agree to the <a>Terms of Service</a> and <a>Privacy Policy</a>{v ? ` (version ${v.terms_version})` : ''}</label></div>
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8, paddingBottom: 24 }}>
            <FormError msg={err} />
            <button className="btn-primary" onClick={submit} disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Accept and continue'}</button>
            <button className="btn-ghost" onClick={signOut} style={{ width: '100%' }}>Not now · Sign out</button>
          </div>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── WELCOME: new or returning ───────── */
function Welcome({ go, onAuthed }) {
  return (
    <Phone caption="Welcome">
      <div className="screen">
        <div className="login-hero welcome-hero">
          <BrandLogo className="welcome-wordmark" />
          <h1>Walk the city<br />with a story in your ears.</h1>
        </div>
        <div className="welcome-actions">
          <button className="btn-primary" onClick={() => go('signup')} style={{ marginBottom: 10 }}>Create an account</button>
          <button className="btn-ghost" onClick={() => go('login')} style={{ width: '100%', marginBottom: 14 }}>I already have an account · Sign in</button>
          <div className="or-row"><div className="or-line" /><span className="or-label">or</span><div className="or-line" /></div>
          <GoogleBtn go={go} onAuthed={onAuthed} dest="home" />
          <button className="btn-ghost" onClick={() => go('home')}>Browse walks without signing in</button>
          <button className="ob-replay-btn welcome-replay" onClick={() => go('splash')}>↺ Replay intro</button>
        </div>
      </div>
    </Phone>
  )
}

function Login({ go, onAuthed, notice }) {
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!LIVE) return go('location-prime')
    if (!email.trim() || !pw) return setErr('Enter your email and password.')
    setErr(''); setBusy(true)
    try {
      await api.auth.login({ email: email.trim(), password: pw })
      await onAuthed()
      go('home')
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <Phone caption="Login">
      <div className="screen">
        <div className="login-hero">
          <span>Footnotes of Bangalore</span>
          <h1>Welcome back.<br />Sign in to walk.</h1>
          <button className="auth-switch" type="button" onClick={() => go('signup')}>New here? Create an account</button>
        </div>
        <div style={{ padding: '20px 18px 0', flex: 1, overflowY: 'auto' }}>
          {notice && <div className="pay-error" role="status" style={{ marginBottom: 10 }}><span>{notice}</span></div>}
          <Field label="Email address" type="email" placeholder="you@email.com" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} />
          <Field label="Password">{id => <PwField id={id} placeholder="••••••••" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key === 'Enter' && submit()} />}</Field>
          <div style={{ textAlign: 'right', marginBottom: 16 }}><span {...press(() => go('forgot'))} style={{ fontSize: 12, color: 'var(--rust)', ...mono, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>Forgot password?</span></div>
          <FormError msg={err} />
          <button className="btn-primary" onClick={submit} disabled={busy} aria-busy={busy} style={{ marginBottom: 10 }}>{busy ? 'Signing in…' : 'Sign in'}</button>
          <div className="or-row"><div className="or-line" /><span className="or-label">or</span><div className="or-line" /></div>
          <GoogleBtn go={go} onAuthed={onAuthed} dest="home" />
          <button className="social-btn" onClick={() => go('otp')}> Sign in with OTP</button>
        </div>
        <button className="explore-btn-big" onClick={() => go('home')}> {LIVE ? 'Browse walks without signing in' : 'Go to Explore'}</button>
      </div>
    </Phone>
  )
}

const GBadge = <span style={{ fontWeight: 800, fontFamily: 'sans-serif' }}>G</span>
function GoogleBtn({ go, onAuthed, dest }) {
  const ref = useRef(null)
  const [err, setErr] = useState('')
  const real = LIVE && !!GOOGLE_ID
  useEffect(() => {
    if (!real) return
    let dead = false
    loadGoogle().then(g => {
      if (dead || !ref.current) return
      g.accounts.id.initialize({ client_id: GOOGLE_ID, callback: async r => {
        try { await api.auth.google(r.credential); await onAuthed(); go(dest) } catch (e) { setErr(friendlyError(e)) }
      } })
      g.accounts.id.renderButton(ref.current, { theme: 'outline', size: 'large', text: 'continue_with', shape: 'pill', width: Math.min(400, Math.floor(ref.current.clientWidth)) })
    }).catch(() => setErr("We couldn't load Google sign-in."))
    return () => { dead = true }
  }, [])
  return (
    <>
      {real
        ? <div ref={ref} style={{ display: 'flex', justifyContent: 'center', minHeight: 44 }} />
        : <button className="social-btn" onClick={() => { if (LIVE) setErr("Google sign-in isn't set up yet. Please use your email for now.") }}>{GBadge} Continue with Google</button>}
      <FormError msg={err} />
    </>
  )
}

// Sign in with a one-time code emailed to the user
function OtpLogin({ go, onAuthed }) {
  const [step, setStep] = useState('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!LIVE) return setStep('code')
    if (!email.trim()) return setErr('Enter your email address.')
    setErr(''); setBusy(true)
    try {
      const r = await api.auth.requestOtp(email.trim())
      if (r && r._dev_otp) setCode(r._dev_otp)   // only present when the server runs in development mode
      setStep('code')
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  const verify = async () => {
    if (!LIVE) return go('location-prime')
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code from your email.')
    setErr(''); setBusy(true)
    try { await api.auth.verifyOtp({ email: email.trim(), code }); await onAuthed(); go('home') }
    catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <Phone caption="Sign in with a code">
      <div className="screen">
        <div className="login-hero">
          <div className="back" {...press(() => go('login'))}>← Back to sign in</div>
          <h1>Sign in with<br />a one-time code.</h1>
        </div>
        <div style={{ padding: '20px 18px 0', flex: 1, overflowY: 'auto' }}>
          {step === 'email' ? (
            <>
              <Field label="Email address" type="email" placeholder="you@email.com" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
              <FormError msg={err} />
              <button className="btn-primary" onClick={send} disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Email me a code'}</button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, color: 'var(--text-soft)', marginBottom: 12 }}>If {email || 'that email'} can receive codes, a 6-digit code is on its way. It expires in a few minutes.</div>
              <Field label="6-digit code" placeholder="123456" autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={e => e.key === 'Enter' && verify()} />
              <FormError msg={err} />
              <button className="btn-primary" onClick={verify} disabled={busy} aria-busy={busy} style={{ marginBottom: 8 }}>{busy ? 'Checking…' : 'Sign in'}</button>
              <button className="btn-ghost" onClick={() => { setStep('email'); setErr('') }}>Use a different email</button>
            </>
          )}
        </div>
      </div>
    </Phone>
  )
}

// Reset a forgotten password with an emailed code
function ForgotPassword({ go, setNotice }) {
  const [step, setStep] = useState('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [pw, setPw] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const send = async () => {
    if (!LIVE) return setStep('reset')
    if (!email.trim()) return setErr('Enter your email address.')
    setErr(''); setBusy(true)
    try {
      const r = await api.auth.forgotPassword(email.trim())
      if (r && r._dev_otp) setCode(r._dev_otp)
      setStep('reset')
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  const reset = async () => {
    if (!LIVE) { setNotice('Password updated. Sign in with your new password.'); return go('login') }
    if (!/^\d{6}$/.test(code)) return setErr('Enter the 6-digit code from your email.')
    if (pw.length < 8) return setErr('Your new password needs at least 8 characters.')
    setErr(''); setBusy(true)
    try {
      await api.auth.resetPassword({ email: email.trim(), code, newPassword: pw })
      setNotice('Password updated. Sign in with your new password.')
      go('login')
    } catch (e) { setErr(friendlyError(e)) } finally { setBusy(false) }
  }
  return (
    <Phone caption="Forgot password">
      <div className="screen">
        <div className="login-hero">
          <div className="back" {...press(() => go('login'))}>← Back to sign in</div>
          <h1>Reset your<br />password.</h1>
        </div>
        <div style={{ padding: '20px 18px 0', flex: 1, overflowY: 'auto' }}>
          {step === 'email' ? (
            <>
              <Field label="Email address" type="email" placeholder="you@email.com" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} />
              <FormError msg={err} />
              <button className="btn-primary" onClick={send} disabled={busy} aria-busy={busy}>{busy ? 'Sending…' : 'Email me a reset code'}</button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 13, color: 'var(--text-soft)', marginBottom: 12 }}>If {email || 'that email'} has an account, a reset code is on its way.</div>
              <Field label="6-digit code" placeholder="123456" autoComplete="one-time-code" inputMode="numeric" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
              <Field label="New password">{id => <PwField id={id} placeholder="Min. 8 characters" autoComplete="new-password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key === 'Enter' && reset()} />}</Field>
              <FormError msg={err} />
              <button className="btn-primary" onClick={reset} disabled={busy} aria-busy={busy}>{busy ? 'Saving…' : 'Set new password'}</button>
            </>
          )}
        </div>
      </div>
    </Phone>
  )
}

/* ───────── LOCATION PRIME ───────── */
const blocks = [[8,8,24,20,.08],[50,8,30,20,.06],[128,8,24,20,.08],[8,44,20,18,.06],[50,44,28,18,.08],[86,44,22,18,.06],[128,44,24,22,.07],[8,80,24,20,.07],[50,80,30,20,.06],[88,80,20,20,.08],[128,80,24,22,.06],[8,115,26,18,.06],[50,115,22,18,.08],[86,115,26,18,.06],[128,115,24,18,.07]]
function LocationPrime({ go }) {
  const [status, setStatus] = useState('idle')
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
  const request = () => {
    if (!navigator.geolocation) return setStatus('denied')
    setStatus('requesting')
    navigator.geolocation.getCurrentPosition(
      () => { if (mounted.current) setStatus('success') },
      () => { if (mounted.current) setStatus('denied') },
      { timeout: 15000 }
    )
  }
  useEffect(() => {
    if (status !== 'success') return
    const t = setTimeout(() => go('home'), 2000)
    return () => clearTimeout(t)
  }, [status])
  const line = (k, a, b, c, d) => <line key={k} x1={a} y1={b} x2={c} y2={d} stroke="rgba(0,41,28,0.08)" strokeWidth="1" />
  return (
    <Phone caption="Location permission priming">
      <div className="screen">
        {status !== 'success' && (
          <div className="loc-prime-screen">
            <div className="loc-map-svg-wrap">
              <svg width="160" height="140" viewBox="0 0 160 140" fill="none">
                <rect width="160" height="140" rx="12" fill="rgba(0,41,28,0.04)" />
                {[line(1,0,35,160,35), line(2,0,70,160,70), line(3,0,105,160,105), line(4,40,0,40,140), line(5,80,0,80,140), line(6,120,0,120,140)]}
                <rect x="35" y="0" width="8" height="140" rx="2" fill="rgba(0,41,28,0.07)" />
                <rect x="0" y="32" width="160" height="8" rx="2" fill="rgba(0,41,28,0.07)" />
                <rect x="115" y="0" width="6" height="140" rx="2" fill="rgba(0,41,28,0.05)" />
                <rect x="0" y="68" width="160" height="6" rx="2" fill="rgba(0,41,28,0.05)" />
                {blocks.map(([x, y, w, h, o], i) => <rect key={i} x={x} y={y} width={w} height={h} rx="3" fill={`rgba(0,41,28,${o})`} />)}
              </svg>
              <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)' }}>
                <div className="loc-pin-pulse" />
                <svg width="24" height="30" viewBox="0 0 24 30" style={{ position: 'absolute', top: -26, left: -12, zIndex: 2 }} fill="none">
                  <path d="M12 0C5.37 0 0 5.37 0 12c0 9 12 18 12 18s12-9 12-18C24 5.37 18.63 0 12 0z" fill="#8B4A2C" />
                  <circle cx="12" cy="12" r="4" fill="white" />
                </svg>
              </div>
            </div>
            <div className="loc-heading">We'll need your location</div>
            <div className="loc-body">We use GPS only while you walk to trigger audio stories as you pass each stop. We never share your location.</div>
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 9 }}>
              <button className="btn-primary" onClick={request} disabled={status === 'requesting'} aria-busy={status === 'requesting'}><Ic i={MapPin} size={16} /> {status === 'requesting' ? 'Requesting location…' : 'Enable location'}</button>
              <button className="btn-ghost" onClick={() => go('home')}>Not now</button>
            </div>
            <div className={cx('loc-denied-text', status === 'denied' && 'show')}>
              Without location, audio stories won't auto-trigger as you walk. You can still play them manually.
              <br /><br />
              <span {...press(() => go('home'))} style={{ cursor: 'pointer', fontWeight: 700, color: 'var(--text)', display: 'inline-flex', alignItems: 'center', minHeight: 44 }}>Continue anyway</span>
            </div>
          </div>
        )}
        <div className={cx('loc-success-wrap', status === 'success' && 'show')} style={{ padding: '48px 24px', alignItems: 'center', justifyContent: 'center', flex: 1, textAlign: 'center' }}>
          <div className="loc-success-check">✓</div>
          <div className="loc-success-label">Location enabled!</div>
          <div style={{ fontSize: 13, color: 'var(--text-soft)', marginTop: 6 }}>Taking you to explore…</div>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── BOOKING SHEET (detail → payment → paid → start) ───────── */
const methods = [
  ['upi', <Ic i={Smartphone} size={22} />, 'UPI', 'Google Pay, PhonePe, Paytm…'],
  ['card', <Ic i={CreditCard} size={22} />, 'Credit / Debit card', 'Visa, Mastercard, RuPay'],
  ['saved', <Ic i={Star} size={22} />, 'Saved HDFC Visa', '…4821'],
]
// Paragraph clamped to 3 lines with a Read more / Show less toggle (button only appears if the text is actually cut)
function ReadMore({ children }) {
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  const ref = useRef(null)
  useLayoutEffect(() => { const el = ref.current; if (el && !open) setCut(el.scrollHeight > el.clientHeight + 1) }, [children, open])
  return (
    <>
      <div ref={ref} className={cx('sheet-text', !open && 'clamp')}>{children}</div>
      {(cut || open) && <button type="button" className="readmore-btn" aria-expanded={open} onClick={() => setOpen(o => !o)}>{open ? 'Show less' : 'Read more'}</button>}
    </>
  )
}

function Sheet({ walk, onClose, onStart, onPurchased, onSignIn }) {
  const [show, setShow] = useState(false)
  const [panel, setPanel] = useState('detail')
  const [method, setMethod] = useState('upi')
  const [paying, setPaying] = useState(false)
  const sheetRef = useRef(null)
  const [payErr, setPayErr] = useState('')
  useEffect(() => { const r = requestAnimationFrame(() => setShow(true)); return () => cancelAnimationFrame(r) }, [])
  const close = cb => { setShow(false); setTimeout(() => (cb || onClose)(), 400) }
  const to = p => { setPanel(p); if (sheetRef.current) sheetRef.current.scrollTop = 0 }
  const pay = async () => {
    if (walk.previewOnly) return
    if (walk.testWalk) { onPurchased(); to('paid'); return }
    if (!navigator.onLine) { setPayErr("You're offline, so we couldn't take the payment. Check your connection and try again. You haven't been charged."); return }
    if (LIVE) {
      if (!api.isSignedIn()) { close(onSignIn); return }
      setPayErr(''); setPaying(true)
      try {
        const b = await api.purchases.buy(walk.id)
        if (b.status !== 'completed') {
          // Real payment: Razorpay Checkout, then the backend verifies the signature. If the verify call is lost
          // (network drop) the webhook still completes the purchase, so poll for it before giving up.
          const cfg = b.gateway_config
          if (!cfg || !cfg.order_id) throw new Error('Online payments are not available right now.')
          let result
          try { result = await openCheckout(cfg, { name: profile.user && profile.user.full_name, email: profile.user && profile.user.email, description: walk.t }) }
          catch (c) {
            setPaying(false)
            setPayErr(c && c.dismissed ? 'Payment cancelled. You have not been charged.' : friendlyError(c && c.failed ? { status: 400, message: c.message } : c, 'We could not open the payment window. You have not been charged.'))
            return
          }
          try { await api.purchases.verify(b.purchase_id, result) }
          catch (e) {
            if (e && e.status && e.status < 500) { setPaying(false); setPayErr(friendlyError(e, 'We could not verify the payment.')); return }
            let done = false
            for (let i = 0; i < 6 && !done; i++) {
              await new Promise(r => setTimeout(r, 2000))
              try { done = (await api.purchases.get(b.purchase_id)).status === 'completed' } catch (_) {}
            }
            if (!done) { setPaying(false); setPayErr('Your payment went through but we could not confirm it yet. Do not pay again: check My Bookings in a minute, or contact support.'); return }
          }
        }
        await api.purchases.bindDevice(b.purchase_id).catch(e => console.warn('bind-device', e))
        onPurchased()
        setPaying(false); to('paid')
      } catch (e) { setPaying(false); setPayErr(friendlyError(e, "We couldn't complete the purchase. You have not been charged.")) }
      return
    }
    setPayErr(''); setPaying(true)
    setTimeout(() => { if (!navigator.onLine) { setPaying(false); setPayErr('The connection dropped before the payment finished. You have not been charged. Please try again.'); return } setPaying(false); to('paid') }, 1800)
  }
  const cls = cx('sheet-panel active', panel !== 'detail' && 'sliding-in')
  useDialog(sheetRef, true, () => close())
  useEffect(() => { // a new panel replaces the focused control: put focus on its first control
    const n = sheetRef.current && sheetRef.current.querySelector('button:not([disabled]), [tabindex]:not([tabindex="-1"])')
    if (n && panel !== 'detail') n.focus({ preventScroll: true })
  }, [panel])
  return (
    <div className={cx('sheet-overlay', show && 'show')} onClick={e => e.target === e.currentTarget && close()}>
      <div className="sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-label={walk.t} tabIndex={-1}>
        {panel === 'detail' && (
          <div className={cls}>
            <div className="sheet-scroll">
              <PhotoHero variant="sheet" slug={walk.neighbourhood} managed={walk.coverImage} photoAlt={walk.coverImage ? walk.t+' walk photograph' : undefined} bg={walk.bg} fallback={walk.icon} onBack={() => close()} close />
              <div className="sheet-intro"><h1 className="sheet-title">{walk.t}</h1><p className="sheet-sub">{walk.theme || 'Self-guided audio walk'}</p></div>
              <div className="sheet-facts">
                <div className="sfact"><Ic i={Languages} size={18} /><div><div className="sk">Language</div><div className="sv">{walk.language}</div></div></div>
                <div className="sfact"><Ic i={Activity} size={18} /><div><div className="sk">Difficulty</div><div className="sv">{walk.difficulty}</div></div></div>
              </div>
              <div className="sheet-stats">
                <div className="sstat"><div className="sv">{walk.distance}</div><div className="sk">Distance</div></div>
                <div className="sstat"><div className="sv">{walk.duration}</div><div className="sk">Duration</div></div>
                <div className="sstat"><div className="sv">{walk.price}</div><div className="sk">Price</div></div>
              </div>
              <div className="section-label">About this walk</div>
              <ReadMore>{walk.overview || walk.desc}</ReadMore>
              <RecommendedTimes walk={walk} />
            </div>
            <div className="bookbar"><div className="bp">{walk.price}<span>One-time purchase</span></div><button className="bookbtn" onClick={() => to('payment')}>{purchaseLabel(walk)}</button></div>
          </div>
        )}
        {panel === 'payment' && (
          <div className={cls}>
            <div className="sheet-scroll"><div className="payment-panel-inner">
              <div className="payment-panel-title" id="pay-title">{walk.testWalk ? 'Test purchase' : 'How would you like to pay?'}</div>
              {LIVE ? <div style={{ fontSize: 13, color: 'var(--text-soft)', marginBottom: 6 }}>{walk.testWalk ? 'Dummy purchase only. No money will be charged and no booking will be created.' : walk.free ? 'Add this free walk to your bookings. No payment is required.' : 'Confirm your purchase. If payment is required, you will choose UPI, card or netbanking in the secure payment window.'}</div> : (
              <div role="radiogroup" aria-labelledby="pay-title">
              {methods.map(([id, icon, name, sub]) => (
                <div key={id} className={cx('payment-method-row', method === id && 'selected')} role="radio" aria-checked={method === id} tabIndex={0} onClick={() => setMethod(id)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setMethod(id) } }}>
                  <div className="payment-radio"><div className="payment-radio-dot" /></div>
                  <div className="payment-method-icon">{icon}</div>
                  <div className="payment-method-label"><div className="payment-method-name">{name}</div><div className="payment-method-sub">{sub}</div></div>
                </div>
              ))}
              </div>
              )}
              {payErr && <div className="pay-error" role="alert"><WifiOff size={16} aria-hidden="true" /><span>{payErr}</span></div>}
              {!walk.free && !walk.testWalk && <div style={{ fontSize: 11, color: 'var(--text-soft)', ...mono, marginTop: 14, padding: 10, background: 'rgba(46,37,32,.04)', borderRadius: 7 }}><Ic i={Lock} size={13} /> Secure checkout.</div>}
            </div></div>
            <div className="pay-bar">
              <button className={cx('pay-btn', paying && 'loading')} onClick={pay} aria-busy={paying} aria-label={paying ? 'Processing payment' : undefined}>
                <span className="pay-btn-text">{walk.testWalk ? 'Confirm dummy purchase' : walk.free ? 'Confirm free walk' : `Pay ${walk.price}`}</span>
                <div className="pay-spinner" />
              </button>
            </div>
          </div>
        )}
        {panel === 'paid' && (
          <div className={cls}>
            <div className="panel-paid">
              <div className="check">✓</div>
              <div className="pt">{walk.testWalk ? 'Test purchase confirmed' : "You're in!"}</div>
              <div className="ps">{walk.t} · start whenever you're ready</div>
              {LIVE && (walk.stops?.[0]?.n || walk.start) && <div className="first-stop-confirmation"><span>First stop</span><strong>{walk.stops?.[0]?.n || walk.start}</strong></div>}
              <button className="btn-primary" style={{ marginTop: 24 }} onClick={() => LIVE ? close(onStart) : to('start')}>Take me to the start</button>
            </div>
          </div>
        )}
        {!LIVE && panel === 'start' && (
          <div className={cls}>
            <div className="startmap"><div className="startpin" /></div>
            <div className="startinfo">
              <div className="sk">Starting point</div>
              <div className="st">{walk.start}</div>
              <button className="btn-primary" style={{ marginTop: 16 }} onClick={() => close(onStart)}>Begin walk</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/* ───────── HOME ───────── */
const cardStyle = (off, n) =>
  off < 0 ? { opacity: 0, transform: 'translateX(-110%) scale(.85)', zIndex: 0, pointerEvents: 'none' }
  : off === 0 ? { opacity: 1, transform: 'translateX(0) scale(1)', zIndex: n, boxShadow: '0 12px 32px rgba(53,58,50,.13)', pointerEvents: 'auto' }
  : off === 1 ? { opacity: .72, transform: 'translateY(12px) scale(.94)', zIndex: n - 1, boxShadow: '0 6px 16px rgba(53,58,50,.09)', pointerEvents: 'none' }
  : off === 2 ? { opacity: .45, transform: 'translateY(22px) scale(.88)', zIndex: n - 2, pointerEvents: 'none' }
  : { opacity: 0, transform: 'translateY(28px) scale(.84)', zIndex: 0, pointerEvents: 'none' }

function Home({ go, openNb, openWalk }) {
  const catalogue = featuredWalks(walks, LIVE)
  const visibleHoods = betaNeighbourhoods(neighbourhoods, walks, LIVE)
  const publicReviews = betaReviews(reviews, walks, LIVE)
  const openFeatured = openWalk
  const [cur, setCur] = useState(0)
  const startPoint = useRef(null)
  const moved = useRef(false)
  const wrapRef = useRef(null)
  const unread = notificationsData.filter(n => n.unread).length
  useEffect(() => {
    const end = (x, y) => {
      if (!startPoint.current) return
      const dx = x - startPoint.current.x
      const dy = y - startPoint.current.y
      startPoint.current = null
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        moved.current = true
        setCur(c => Math.max(0, Math.min(Math.max(0, catalogue.length - 1), c + (dx < 0 ? 1 : -1))))
      }
    }
    const mu = e => end(e.clientX, e.clientY)
    const te = e => { const p = e.changedTouches[0]; if (p) end(p.clientX, p.clientY) }
    const cancel = () => { startPoint.current = null; moved.current = false }
    document.addEventListener('mouseup', mu)
    document.addEventListener('touchend', te)
    document.addEventListener('touchcancel', cancel)
    window.addEventListener('blur', cancel)
    return () => {
      document.removeEventListener('mouseup', mu)
      document.removeEventListener('touchend', te)
      document.removeEventListener('touchcancel', cancel)
      window.removeEventListener('blur', cancel)
    }
  }, [])
  // keep keyboard focus on the front card when arrow keys change it
  useEffect(() => { const w = wrapRef.current; if (w && w.contains(document.activeElement)) { const c = w.querySelector(`[data-i="${cur}"]`); c && c.focus({ preventScroll: true }) } }, [cur])
  const selectFeatured = delta => {
    moved.current = false
    setCur(c => Math.max(0, Math.min(Math.max(0, catalogue.length - 1), c + delta)))
  }
  useEffect(() => { setCur(c => Math.min(c, Math.max(0, catalogue.length - 1))) }, [catalogue.length])
  const stackKeys = e => {
    if (e.key === 'ArrowRight') { e.preventDefault(); selectFeatured(1) }
    if (e.key === 'ArrowLeft') { e.preventDefault(); selectFeatured(-1) }
  }
  return (
    <Phone tab="home" go={go} caption="Home — swipe cards · explore a walk">
      <div className="screen">
        <div className="hdr home-brand-header">
          <div className="home-brand-row">
            <BrandLogo className="home-wordmark" />
            <button className="frostbtn bell" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} title="Notifications" onClick={() => go('notifications')}>
              <Ic i={Bell} />{!!unread && <i className="bell-dot" aria-hidden="true" />}
            </button>
          </div>
          <h1 className="hdr-title">Ready to walk?</h1>
          <p className="home-location"><Ic i={MapPin} size={16} /> Bangalore, on foot</p>
          {LIVE && !api.isSignedIn() && <div className="guest-account-actions">
            <button className="btn-primary" onClick={() => go('signup')}>Create an account</button>
            <button className="btn-ghost" onClick={() => go('login')}>Sign in</button>
          </div>}
          <button className="hdr-search" onClick={() => go('explore')}><Ic i={Search} size={16} /> Search walks &amp; neighbourhoods</button>
        </div>

        <div className="stack-section">
          <div className="stack-label">Featured walks</div>
          {catalogue.length > 0 ? <>
          <div className="stack-wrap" ref={wrapRef} role="group" aria-roledescription="carousel" aria-label="Featured walks" onKeyDown={stackKeys}>
            {catalogue.map((w, i) => (
              <div key={w.id} className="stack-card" data-i={i} style={cardStyle(i - cur, catalogue.length)}
                role="button" tabIndex={i === cur ? 0 : -1} aria-hidden={i === cur ? undefined : true} aria-label={w.previewOnly ? `${w.t}, coming soon` : `Explore ${w.t}, ${w.price}, ${w.distance}, ${w.duration}`}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFeatured(w) } }}
                onMouseDown={e => { moved.current = false; startPoint.current = { x: e.clientX, y: e.clientY } }}
                onTouchStart={e => { moved.current = false; const p = e.touches[0]; if (p) startPoint.current = { x: p.clientX, y: p.clientY } }}
                onClick={() => { if (moved.current) { moved.current = false; return } openFeatured(w) }}>
                <div className="card-img" style={{ background: w.bg }}>
                  <Photo slug={w.neighbourhood} managed={w.coverImage} alt={w.coverImage ? w.t+' walk photograph' : undefined} fallback={<div className="card-icon">{w.icon}</div>} />
                  <div className="card-tag">{w.previewOnly ? 'Coming soon' : w.theme || 'Audio walk'}</div>
                  {!w.previewOnly && <div className="card-price">{w.price}</div>}
                </div>
                <div className="card-bottom">
                  <div className="card-name-block"><div className="cname">{w.t}</div></div>
                  <div className="card-info-row">
                    <div className="card-bar-info">
                      {!w.previewOnly && <span className="card-rating"><Ic i={Star} size={14} /> {w.rating}</span>}
                      <span className="card-meta">{w.previewOnly ? 'Walk in preparation' : w.meta}</span>
                    </div>
                    <span className="card-cta">{w.previewOnly ? 'Details' : 'Explore walk'} <Ic i={ChevronRight} size={16} /></span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div className="nob-featured-controls" role="group" aria-label="Browse featured walks">
            <button className="nob-carousel-btn" type="button" aria-label="Previous featured walk" disabled={cur <= 0} onClick={() => selectFeatured(-1)}><Ic i={ChevronLeft} size={19} /></button>
            <div className="nob-featured-indicator">
              <span className="nob-featured-count" aria-live="polite" aria-atomic="true">{Math.min(cur + 1, catalogue.length)} / {catalogue.length}<span className="sr-only"> · {catalogue[cur]?.t || ''}</span></span>
              <div className="stack-dots" aria-hidden="true">{catalogue.map((w, i) => <div key={w.id} className={cx('stack-dot', i === cur && 'active')} />)}</div>
            </div>
            <button className="nob-carousel-btn" type="button" aria-label="Next featured walk" disabled={cur >= catalogue.length - 1} onClick={() => selectFeatured(1)}><Ic i={ChevronRight} size={19} /></button>
          </div>
          </> : <div className="nob-featured-empty" role="status">New walks are being prepared. Explore again soon.</div>}
        </div>

        <div className="nbhood-strip-section">
          <div className="stack-label" style={{ marginBottom: 10 }}>By neighbourhood</div>
          <div className="nbhood-strip">
            {visibleHoods.map(nb => (
              <div className="nbhood-chip" key={nb?.slug} {...press(() => openNb(nb), `${nb.name} neighbourhood`)}>
                <div className="nbhood-chip-img" style={{ background: nb.bg }}>
                  <Photo slug={nb.slug} fallback={nb.emoji} />
                </div>
                <div className="nbhood-chip-name">{nb.name}</div>
                {nb.tagline === 'Coming soon' && <span className="nbhood-coming-soon">Coming soon</span>}
              </div>
            ))}
          </div>
        </div>

        {publicReviews.length > 0 && <div className="reviews-section">
          <h2>What walkers say</h2>
          <div className="review-scroll"><Reviews list={publicReviews.slice(0, 4)} /></div>
        </div>}
      </div>
    </Phone>
  )
}

/* ───────── EXPLORE ───────── */
const filterGroups = {
  neighbourhood: BETA_WALKS.map(item => item.name),
  duration: ['< 60 min', '60–90 min', '> 90 min'],
  price: ['Free', '< ₹200', '₹200+'],
}
const emptyFilters = { neighbourhood: [], duration: [], price: [], theme: [] }
function matches(w, q, f) {
  if (q && ![w.t, w.tag, w.theme, w.neighbourhood].some(s => String(s ?? '').toLowerCase().includes(q))) return false
  if (f.neighbourhood.length && !f.neighbourhood.includes(w.tag)) return false
  if (f.theme.length && !f.theme.includes(w.theme)) return false
  if (f.price.length) {
    if(w.previewOnly)return false
    const p = w.price === 'Free' ? 0 : parseInt(w.price.replace('₹', ''))
    const ok = f.price.some(x => (x === 'Free' && w.price === 'Free') || (x === '< ₹200' && w.price !== 'Free' && p < 200) || (x === '₹200+' && w.price !== 'Free' && p >= 200))
    if (!ok) return false
  }
  if (f.duration.length) {
    const m = parseInt(w.duration)
    const ok = f.duration.some(d => (d === '< 60 min' && m < 60) || (d === '60–90 min' && m >= 60 && m <= 90) || (d === '> 90 min' && m > 90))
    if (!ok) return false
  }
  return true
}
function Explore({ go, openWalk }) {
  const [val, setVal] = useState('')
  const [q,setQ]=useState('')
  const [visibleLimit,setVisibleLimit]=useState(24)
  useEffect(()=>{const timer=setTimeout(()=>{setQ(val.trim().toLowerCase());setVisibleLimit(24)},180);return()=>clearTimeout(timer)},[val])
  const [f, setF] = useState(emptyFilters)
  // Catalogue is already hydrated by App. Do not show a synthetic loading delay.
  const loading = false
  const toggle = (g, o) => {setVisibleLimit(24);setF(p => ({ ...p, [g]: p[g].includes(o) ? p[g].filter(x => x !== o) : [...p[g], o] }))}
  const clear = () => { setF(emptyFilters); setVal('');setQ('');setVisibleLimit(24) }
  const active = Object.values(f).some(a => a.length) || !!val
  const catalogue = betaWalks(walks, LIVE)
  const groups = { ...filterGroups, neighbourhood: LIVE ? [...new Set(catalogue.map(w=>w.tag).filter(Boolean))] : filterGroups.neighbourhood, theme: [...new Set(catalogue.filter(w => !w.previewOnly).map(w => w.theme).filter(Boolean))] }
  const visible = catalogue.filter(w => matches(w, q, f))   // non-matching walks are removed, so results reflow
  return (
    <Phone tab="explore" go={go} caption="Explore / browse all walks">
      <div className="screen explore-screen">
        <div className="explore-band"><h1>All walks</h1></div>
        <div className="explore-search-wrap">
          <input className="explore-search-input" type="search" aria-label="Search walks and neighbourhoods" placeholder="Search walks, neighbourhoods…" value={val} onChange={e => setVal(e.target.value)} />
          <div className="explore-chips-wrap" role="group" aria-label="Filters">
            {Object.entries(groups).filter(([, opts]) => opts.length).flatMap(([g, opts], gi) => [
              gi > 0 && <span key={g + '-sep'} className="chip-sep" aria-hidden="true" />,
              ...opts.map(o => (
                <button key={g + o} type="button" aria-pressed={f[g].includes(o)} className={cx('explore-chip', f[g].includes(o) && 'active')} onClick={() => toggle(g, o)}>{o}</button>
              )),
            ])}
          </div>
          <div className="explore-count-row">
            <span className="explore-count" role="status" aria-live="polite">{loading ? 'Loading walks…' : `${visible.length} ${visible.length === 1 ? 'walk' : 'walks'}`}</span>
            {active && <button type="button" className="explore-clear" onClick={clear}>Clear all</button>}
          </div>
        </div>
        <div className="explore-grid">
          {loading ? [0, 1, 2, 3].map(i => <div key={i} className="skeleton" style={{ height: 145, borderRadius: 10 }} />) : (
            <>
              {visible.slice(0,visibleLimit).map((w, i) => (
                <div key={w.id} className="explore-card stagger-item" role="button" tabIndex={0} style={{ animationDelay: Math.min(i, 5) * 35 + 'ms' }}
                  onClick={() => openWalk(w)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), openWalk(w))}>
                  <div className="explore-card-img" style={{ background: w.bg }}>
                    <Photo slug={w.neighbourhood} managed={w.coverImage} alt={w.coverImage ? w.t+' walk photograph' : undefined} fallback={<div className="explore-card-emoji">{w.icon}</div>} />
                    <div className="explore-card-tag">{w.previewOnly ? "Coming soon" : w.theme || "Audio walk"}</div>
                  </div>
                  <div className="explore-card-body">
                    <div className="explore-card-name">{w.t}</div>
                    <div className="explore-card-meta">{LIVE && w.tag && w.tag !== w.t ? w.tag + " · " : ""}{w.previewOnly ? "Walk in preparation" : w.meta}</div>
                    {!w.previewOnly && <div className="explore-card-price">{w.price}</div>}
                  </div>
                </div>
              ))}
              {visible.length>visibleLimit&&<button type="button" className="btn-ghost" style={{gridColumn:'1/-1',marginBottom:12}} onClick={()=>setVisibleLimit(n=>n+24)}>Show more walks ({visible.length-visibleLimit})</button>}
              {!visible.length && (
                <div className="explore-empty empty-state" style={{ gridColumn: '1/-1' }}>
                  <div className="empty-icon"><Ic i={Search} size={34} /></div>
                  <div className="empty-title">No walks match</div>
                  <div className="empty-body">Try a different search or adjust your filters.</div>
                  <button className="btn-ghost empty-cta" onClick={clear} style={{ width: 'auto', padding: '9px 18px', fontSize: 13 }}>Clear filters</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </Phone>
  )
}

/* ───────── WALK DETAIL ───────── */
// Load only the selected walk's details, including signed preview audio and
// ownership state. Do not render actionable purchase controls until verified.
function WalkDetailLoader({walk:w,onReady,...props}) {
  const [error,setError]=useState(''),[attempt,setAttempt]=useState(0)
  const needs=LIVE&&w?.id&&!w.detailsLoaded&&!w.testWalk
  useEffect(()=>{
    if(!needs)return
    let dead=false
    setError('')
    api.tours.detail(w.id).then(detail=>{
      if(!dead&&detail?.id===w.id&&typeof detail.is_published==='boolean')onReady(toWalk(detail))
      else if(!dead)setError('Could not verify this walk.')
    }).catch(e=>{if(!dead)setError(friendlyError(e))})
    return()=>{dead=true}
  },[w?.id,needs,attempt])
  if(!needs)return <WalkDetail walk={w} {...props}/>
  return <Phone caption="Walk detail"><div className="screen walk-detail-placeholder">
    <button type="button" className="btn-ghost" onClick={props.onBack}>Back to walks</button>
    {error?<div className="empty-state"><div className="empty-title">Could not load walk</div><p>{error}</p><button className="btn-primary" type="button" onClick={()=>setAttempt(n=>n+1)}>Try again</button></div>:
      <div role="status" aria-label="Loading walk details"><div className="skeleton" style={{height:230,margin:'16px 0',borderRadius:16}}/><div className="skeleton" style={{height:28,width:'70%',marginBottom:12}}/><div className="skeleton" style={{height:80}}/><p>Loading walk details…</p></div>}
  </div></Phone>
}

function WalkDetail({ walk: w, onBack, onStart, onSignIn, onBookings, onPassport }) {
  const [scroll, setScroll] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [elapsed, setElapsed] = useState(0)
  const [booking, setBooking] = useState(false)
  const [justPurchased, setJustPurchased] = useState(false)
  const audioRef = useRef(null)
  const realSample = LIVE && !!w.sampleUrl
  const [dur, setDur] = useState(realSample ? 0 : 15)
  useEffect(() => {
    const a = audioRef.current
    return () => { if (a) a.pause() }
  }, [])
  useEffect(() => {
    if (!playing || realSample || w.previewOnly) return
    const timer = setInterval(() => setElapsed(p => Math.min(dur, p + 1)), 1000)
    return () => clearInterval(timer)
  }, [playing, realSample, dur, w.previewOnly])
  useEffect(() => {
    if (!realSample && elapsed >= dur) setPlaying(false)
  }, [elapsed, dur, realSample])
  const seek = value => {
    if (realSample) {
      if (audioRef.current && Number.isFinite(audioRef.current.duration)) audioRef.current.currentTime = value
    }
    setElapsed(value)
  }
  const toggle = () => {
    if (w.previewOnly) return
    if (realSample) {
      const a = audioRef.current
      if (!a) return
      if (playing) a.pause()
      else {
        if (a.ended) a.currentTime = 0
        a.play().catch(() => setPlaying(false))
      }
      return
    }
    if (playing) setPlaying(false)
    else { if (elapsed >= dur) setElapsed(0); setPlaying(true) }
  }
  const walkReviews = reviews.filter(r => r.walkId === w.id)
  const signedIn = LIVE && api.isSignedIn()
  const action = walkEntryAction({ walk: w, live: LIVE, signedIn, upcoming: bookingsData.upcoming, past: bookingsData.past, justPurchased })
  const actionLabel = { start: 'Start walk', resume: 'Resume walk', bookings: 'View bookings', passport: 'View passport' }[action] || purchaseLabel(w)
  const enter = () => {
    if (action === 'start' || action === 'resume') return onStart()
    if (action === 'bookings') return onBookings()
    if (action === 'passport') return onPassport()
    if (LIVE && !signedIn && !w.testWalk) return onSignIn()
    setBooking(true)
  }
  const purchased = () => {
    setJustPurchased(true)
    if (LIVE && !w.testWalk) hydrateUser().catch(() => {})
  }
  return (
    <Phone caption="Walk detail" overlay={booking && <Sheet walk={w} onClose={() => setBooking(false)} onStart={onStart} onPurchased={purchased} onSignIn={onSignIn} />}>
      <div className={cx('screen detail-screen', !w.previewOnly && 'has-purchase')} onScroll={e => setScroll(e.currentTarget.scrollTop)}>
        <PhotoHero variant="detail" slug={w.neighbourhood} managed={w.coverImage} photoAlt={w.coverImage ? w.t+' walk photograph' : undefined} bg={w.bg} fallback={w.icon} scroll={scroll} onBack={onBack} />
        <div className="detail-hero-content">
          <h1 className="detail-title">{w.t}</h1>
          {w.testWalk && <div className="preview-notice" role="status">Local test walk · Dummy purchase · No real payment</div>}
          <div className="detail-subtitle">{w.previewOnly ? 'Coming soon' : w.theme || 'Self-guided audio walk'}</div>
          {!w.previewOnly && <div className="detail-rating"><span className="stars" aria-hidden="true">{w.stars}</span><span>{w.reviewCount ? `${w.rating} (${w.reviewCount} reviews)` : 'No ratings yet'}</span></div>}
          {!w.previewOnly && <div className="detail-facts">
            {[[w.distance, 'Distance'], [w.duration, 'Duration'], [w.difficulty, 'Difficulty']].filter(([v]) => v).map(([v,k]) => <div key={k}><span>{k}</span><strong>{v}</strong></div>)}
          </div>}
        </div>
        <section className="detail-section walk-overview"><h2>About this walk</h2><p>{w.overview || w.desc}</p></section>
        <RecommendedTimes walk={w} />
        {!!w.galleryImages?.length && <section className="detail-section">
          <h2>Photos</h2>
          <div className="gallery-strip">{w.galleryImages.map((url,i) => (
            <div className="gallery-thumb" key={url} style={{background:w.bg}}>
              <Photo slug={w.neighbourhood} managed={url} managedOnly alt={w.t+' photograph '+(i+1)} fallback={<span>Photo unavailable</span>} />
            </div>
          ))}</div>
        </section>}
        {w.testWalk && !!w.stops?.length && <section className="detail-section">
          <h2>All {w.stops.length} stops</h2>
          <ol className="walk-stop-list">{w.stops.map((stop,i)=><li key={i}><span className="walk-stop-number">{String(i+1).padStart(2,'0')}</span><span>{stop.n}{stop.d && <small>{stop.d}</small>}</span>{w.testWalk && !w.testStops[i]?.audioUrl && <small>No audio yet</small>}</li>)}</ol>
        </section>}
        {w.previewOnly ? <div className="preview-notice" role="status">This walk is in preparation. Booking and navigation will become available when its route and audio are ready.</div> : <>
        {(!LIVE || realSample) && <div className="detail-section">
          <div className="detail-sect-label">Listen to a sample</div>
          <div className="audio-sample-card">
            <div className="audio-sample-title">Audio preview</div>
            {realSample && <audio ref={audioRef} src={api.mediaUrl(w.sampleUrl)} preload="metadata"
              onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setDur(e.currentTarget.duration) }}
              onTimeUpdate={e => setElapsed(e.currentTarget.currentTime)}
              onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)} onError={() => setPlaying(false)} />}
            <div className="audio-preview-row">
              <button className="play-btn" aria-label={playing ? 'Pause sample' : 'Play sample'} onClick={toggle}><Ic i={playing ? Pause : Play} size={20} /></button>
              <AudioWaveform current={elapsed} duration={dur} playing={playing} onSeek={seek} label="Seek preview" />
            </div>
          </div>
        </div>}

        {!LIVE && <div className="detail-section">
          <div className="detail-sect-label">Photos</div>
          <div className="gallery-strip">
            {[w.bg, '#B8A898', '#A28D6E', '#2E2520'].map((bg, i) => (
              <div className="gallery-thumb" key={i} style={{ background: bg }}>
                <Photo slug={w.neighbourhood} n={i} fallback={w.icon} />
              </div>
            ))}
          </div>
        </div>}

        <div className="detail-section">
          <div className="detail-sect-label">What's included</div>
          <ul className="included-list">{w.included.map(t => <li className="included-item" key={t}><div className="included-check">✓</div>{t}</li>)}</ul>
        </div>

        <div className="detail-section">
          <div className="detail-sect-label">Fitness &amp; accessibility</div>
          <div className="tags-row">{w.tags.map(t => <span className="pill" key={t}>{t}</span>)}</div>
        </div>

        <div className="detail-section" style={{ marginBottom: 6 }}><div className="detail-sect-label">Reviews</div></div>
        {walkReviews.length
          ? <div className="review-scroll" style={{ paddingLeft: 16, paddingRight: 36, paddingBottom: 10 }}><Reviews list={walkReviews} /></div>
          : <div className="inline-empty">No reviews yet. Be the first to review this walk after you've walked it.</div>}

        </>}
      </div>
      {!w.previewOnly && <div className="detail-sticky-bar visible">
          <div><div className="detail-price-big">{action === 'buy' ? w.price : action === 'passport' ? 'Completed' : 'Purchased'}</div><div className="detail-price-sub">{w.testWalk ? 'Test only · No charge' : action === 'buy' ? (w.free ? 'Free walk' : 'One-time purchase') : 'Your booking'}</div></div>
          <button className="bookbtn" style={{ flexShrink: 0 }} onClick={enter}>{actionLabel}</button>
        </div>}
    </Phone>
  )
}

/* ───────── BOOKINGS ───────── */
function QR({ id }) {
  const hash = [...id].reduce((a, c) => a + c.charCodeAt(0), 0)
  const cells = []
  for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
    const corner = (r < 3 && c < 3) || (r < 3 && c > 3) || (r > 3 && c < 3)
    if (corner || (hash * r + c * 7) % 3 === 0) cells.push(<rect key={r * 7 + c} x={c * 9 + 2} y={r * 9 + 2} width="8" height="8" fill="#2E2520" />)
  }
  const finder = (x, y) => <g key={x + '-' + y}><rect x={x} y={y} width="20" height="20" rx="2" fill="none" stroke="#2E2520" strokeWidth="2" /><rect x={x + 3} y={y + 3} width="14" height="14" fill="#2E2520" rx="1" /></g>
  return (
    <svg className="qr-svg" viewBox="0 0 65 65" fill="none">
      <rect width="65" height="65" fill="white" rx="4" />{cells}{finder(2, 2)}{finder(43, 2)}{finder(2, 43)}
    </svg>
  )
}
function Bookings({ go, startWalk }) {
  const [tab, setTab] = useState('upcoming')
  const [data, setData] = useState(bookingsData)
  const [open, setOpen] = useState({})
  const [collapsing, setCollapsing] = useState(null)
  const [cancelId, setCancelId] = useState(null)
  const refs = { upcoming: useRef(null), past: useRef(null) }
  const cancelRef = useRef(null)
  const [ul, setUl] = useState({ left: 0, width: 0 })
  useLayoutEffect(() => { const b = refs[tab].current; if (b) setUl({ left: b.offsetLeft, width: b.offsetWidth }) }, [tab])
  const [cancelErr, setCancelErr] = useState('')
  const confirm = async () => {
    const id = cancelId
    if (LIVE) {
      try { await api.purchases.cancel(id) } catch (e) { setCancelErr(friendlyError(e, "We couldn't cancel this booking.")); return }
    }
    setCancelErr(''); setCancelId(null); setCollapsing(id)
    setTimeout(() => { setData(d => ({ ...d, upcoming: d.upcoming.filter(b => b.id !== id) })); setCollapsing(null) }, 320)
  }
  const [moveErr, setMoveErr] = useState('')
  const moveHere = async b => {
    try { await api.purchases.rebindDevice(b.id); await hydrateUser(); setData({ upcoming: [...bookingsData.upcoming], past: [...bookingsData.past] }); setMoveErr('') }
    catch (e) { setMoveErr(friendlyError(e, "We couldn't move this walk to this device.")) }
  }
  const [reviewFor, setReviewFor] = useState(null)
  const [rv, setRv] = useState({ stars: 0, text: '', err: '', busy: false })
  const openReview = b => { setRv({ stars: 0, text: '', err: '', busy: false }); setReviewFor(b) }
  const sendReview = async () => {
    if (!rv.stars) return setRv(x => ({ ...x, err: 'Tap a star to rate this walk.' }))
    if (!LIVE) { setData(d => ({ ...d, past: d.past.map(x => (x.id === reviewFor.id ? { ...x, reviewed: true } : x)) })); setReviewFor(null); return }
    setRv(x => ({ ...x, busy: true, err: '' }))
    try {
      await api.social.rate(reviewFor.tourId, rv.stars)
      if (rv.text.trim()) await api.social.comment(reviewFor.tourId, rv.text.trim())
      await hydrateUser()
      setData({ upcoming: [...bookingsData.upcoming], past: [...bookingsData.past] })
      setReviewFor(null)
    } catch (e) { setRv(x => ({ ...x, busy: false, err: friendlyError(e) })) }
  }
  const readyText = b => b.validUntil ? 'Valid until ' + b.validUntil : 'Ready to start any time'
  const list = data[tab]
  useDialog(cancelRef, !!cancelId, () => setCancelId(null))
  const cancelSheet = (
    <div className={cx('cancel-sheet-overlay', cancelId && 'show')} aria-hidden={!cancelId}>
          <div className="cancel-sheet" ref={cancelRef} role="dialog" aria-modal="true" aria-labelledby="cancel-title" aria-describedby="cancel-body" tabIndex={-1}>
            <div className="cancel-title" id="cancel-title">Cancel booking?</div>
            <div className="cancel-body" id="cancel-body">This will cancel your walk. You'll receive a full refund within 5–7 business days, as the walk hasn't started yet.</div>
            {cancelErr && <div className="pay-error" role="alert" style={{ marginBottom: 10 }}><span>{cancelErr}</span></div>}
            <div style={{ display: 'flex', gap: 9 }}>
              <button className="btn-ghost" style={{ flex: 1 }} onClick={() => { setCancelId(null); setCancelErr('') }}>Keep it</button>
              <button className="btn-primary" style={{ flex: 1, background: 'var(--error)' }} onClick={confirm}>Yes, cancel</button>
            </div>
          </div>
        </div>
  )
  return (
    <Phone tab="bookings" go={go} caption="My bookings — ready to walk & completed" overlay={<>{cancelSheet}{reviewFor && (
      <div className="cancel-sheet-overlay show">
        <div className="cancel-sheet" role="dialog" aria-modal="true" aria-labelledby="rv-title" tabIndex={-1}>
          <div className="cancel-title" id="rv-title">How was {reviewFor.walkName}?</div>
          <div role="radiogroup" aria-label="Your rating" style={{ display: 'flex', gap: 4, justifyContent: 'center', margin: '4px 0 10px' }}>
            {[1, 2, 3, 4, 5].map(n => (
              <button key={n} type="button" role="radio" aria-checked={rv.stars === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setRv(x => ({ ...x, stars: n }))}
                style={{ background: 'none', border: 0, fontSize: 30, lineHeight: 1, minWidth: 44, minHeight: 44, cursor: 'pointer', color: rv.stars >= n ? 'var(--rust)' : 'var(--text-soft)' }}>{rv.stars >= n ? '★' : '☆'}</button>
            ))}
          </div>
          <textarea className="field" aria-label="Your comment (optional)" placeholder="Add a comment (optional)" maxLength={500} rows={3} value={rv.text} onChange={e => setRv(x => ({ ...x, text: e.target.value }))} style={{ marginBottom: 10, resize: 'none' }} />
          {rv.err && <div className="pay-error" role="alert" style={{ marginBottom: 10 }}><span>{rv.err}</span></div>}
          <div style={{ display: 'flex', gap: 9 }}>
            <button className="btn-ghost" style={{ flex: 1 }} onClick={() => setReviewFor(null)}>Not now</button>
            <button className="btn-primary" style={{ flex: 1 }} onClick={sendReview} disabled={rv.busy}>{rv.busy ? 'Sending…' : 'Send'}</button>
          </div>
        </div>
      </div>
    )}</>}>
      <div className="screen">
        <div className="bookings-hdr"><h1>My Bookings</h1></div>
        <div className="tabs-wrap" role="tablist" aria-label="Bookings">
          <button ref={refs.upcoming} role="tab" aria-selected={tab === 'upcoming'} className={cx('tab-btn', tab === 'upcoming' && 'active')} onClick={() => setTab('upcoming')}>Ready to walk</button>
          <button ref={refs.past} role="tab" aria-selected={tab === 'past'} className={cx('tab-btn', tab === 'past' && 'active')} onClick={() => setTab('past')}>Completed</button>
          <div className="tab-underline" style={ul} />
        </div>
        {moveErr && <div className="pay-error" role="alert" style={{ margin: '0 16px 8px' }}><span>{moveErr}</span></div>}
        <div className="tab-content">
          <div className="tab-pane active" key={tab} role="tabpanel">
            {!list.length ? (
              <div className="empty-state">
                <div className="empty-icon"><Ic i={Ticket} size={34} /></div>
                <div className="empty-title">{tab === 'upcoming' ? 'No walks ready' : 'No completed walks'}</div>
                <div className="empty-body">{tab === 'upcoming' ? 'Get a walk and your ticket will show up here, ready to start any time.' : 'Finish a walk to see it here.'}</div>
                {tab === 'upcoming' && <button className="btn-ghost empty-cta" style={{ width: 'auto', padding: '9px 18px', fontSize: 13 }} onClick={() => go('explore')}>Explore walks</button>}
              </div>
            ) : list.map(b => (
              <div key={b.id} className={cx('ticket-card', tab === 'past' && 'past', open[b.id] && 'expanded', collapsing === b.id && 'collapsing')}>
                <div className="ticket-top" {...press(() => setOpen(o => ({ ...o, [b.id]: !o[b.id] })))} aria-expanded={!!open[b.id]}>
                  <div className="ticket-thumb" style={{ background: b.bg }}>
                    <Photo managed={walks.find(w=>w.id===b.tourId)?.coverImage || b.walk?.coverImage} slug={b.neighbourhood.toLowerCase().replace(/\s+/g, '-')} fallback={b.icon} />
                  </div>
                  <div className="ticket-info">
                    <div className="ticket-walk-name">{b.walkName}</div>
                    <div className="ticket-meta">{b.neighbourhood}</div>
                    <div className="ticket-date">{tab === 'upcoming' ? readyText(b) : `Walked ${b.walkedOn}`}</div>
                    <div className="ticket-tap-hint">Tap to {tab === 'upcoming' ? 'expand QR' : 'view details'}</div>
                  </div>
                  <div style={{ fontSize: 13, ...mono, fontWeight: 700 }}>{b.price}</div>
                </div>
                <div className="ticket-perf" />
                <div className="ticket-qr-section">
                  <div className="ticket-qr-inner">
                    <QR id={b.id} />
                    <div className="ticket-id">BOOKING ID<br /><strong>{b.ref || b.id}</strong><br />{tab === 'upcoming' ? readyText(b) : `Walked ${b.walkedOn}`}<br />{b.neighbourhood}</div>
                  </div>
                </div>
                <div className="ticket-actions">
                  {tab === 'upcoming' ? (
                    <>
                      {b.deviceStatus === 'other_device'
                        ? <button className="ticket-action-btn primary" onClick={() => moveHere(b)}>Use on this device</button>
                        : (b.walk || walks.find(w => w.id === b.tourId || (!LIVE && w.t === b.walkName))) && <button className="ticket-action-btn primary" onClick={() => startWalk(b.walk || walks.find(w => w.id === b.tourId || (!LIVE && w.t === b.walkName)))}>{b.walkStatus === 'in_progress' ? 'Resume walk' : 'Start walk'}</button>}
                      <button className="ticket-action-btn danger" onClick={() => setCancelId(b.id)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      <button className="ticket-action-btn primary" onClick={() => go('explore')}>More walks</button>
                      {!b.reviewed && <button className="ticket-action-btn" onClick={() => openReview(b)}>Leave review</button>}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── PASSPORT ───────── */
function Passport({ go, earned }) {
  const [flipped, setFlipped] = useState({})
  const collected = passportSlots.filter(s => s.collected).length
  return (
    <Phone tab="passport" go={go} caption="Passport">
      <div className="screen">
        <div className="passport-hdr">
          <h1>My Passport</h1>
          <div className="count">{collected} of {passportSlots.length} neighbourhoods collected</div>
        </div>
        <div style={{ flex: 1, overflowY: 'auto' }}>
          <div className="stamp-grid">
            {passportSlots.map((s, i) => {
              const just = earned === s.slug && s.collected
              return (
                <div key={s.slug} className={cx('stamp-slot stagger-item', just && 'just-earned', flipped[s.slug] && 'flipped')}
                  style={{ animationDelay: (just ? 50 : i * 40) + 'ms' }}
                  {...(s.collected
                    ? { ...press(() => setFlipped(f => ({ ...f, [s.slug]: !f[s.slug] })), `${s.name} stamp, collected on ${s.date} for ${s.walkName}. Tap to flip.`), 'aria-pressed': !!flipped[s.slug] }
                    : { role: 'img', 'aria-label': `${s.name} stamp, not yet collected` })}>
                  <div className="stamp-inner">
                    <PassportStampFace slot={s} />
                    <div className="stamp-face stamp-back">
                      <StampMark slug={s.slug} />
                      {s.collected
                        ? <><div className="stamp-back-name">{s.walkName}</div><div className="stamp-back-date">{s.date}</div></>
                        : <div className="stamp-back-name" style={{ fontSize: 11, opacity: .6 }}>Not yet explored</div>}
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
          {LIVE&&api.isSignedIn()&&<QuestPassport key={profile.user?.id||'passport'} api={api}/>}
        </div>
      </div>
    </Phone>
  )
}

/* ───────── NEIGHBOURHOOD ───────── */
function Neighbourhood({ nb, go, openWalk }) {
  const [scroll, setScroll] = useState(0)
  const list = betaWalks(walks, LIVE).filter(w => LIVE ? w.neighbourhood === nb.slug : betaProfile(w.neighbourhood)?.slug === betaProfile(nb.slug)?.slug)
  return (
    <Phone caption="Neighbourhood hub — Malleshwaram">
      <div className="screen" onScroll={e => setScroll(e.currentTarget.scrollTop)}>
        <PhotoHero variant="nb" slug={nb.slug} bg={nb.bg} fallback={nb.emoji} scroll={scroll} onBack={() => go('home')} />
        <div className="nb-hero-title"><h1>{nb.name}</h1><p>{nb.tagline}</p></div>
        <div className="nb-context">{nb.description}</div>
        <div className="nb-walks-label">Walks in this neighbourhood</div>
        <div>
          {!list.length
            ? <div style={{ padding: 16, fontSize: 13, color: 'var(--text-soft)' }}>No walks yet in this neighbourhood. Coming soon!</div>
            : list.map((w, i) => (
              <div key={w.id} className="nb-walk-row stagger-item" style={{ animationDelay: i * 60 + 'ms' }} {...press(() => openWalk(w), `${w.t}, ${w.previewOnly ? "coming soon" : w.meta + ", " + w.price}`)}>
                <div className="nb-walk-thumb" style={{ background: w.bg }}>
                  <Photo slug={w.neighbourhood} managed={w.coverImage} alt={w.coverImage ? w.t+' walk photograph' : undefined} fallback={w.icon} />
                </div>
                <div><div className="nb-walk-name">{w.t}</div><div className="nb-walk-meta">{w.previewOnly ? "Coming soon" : w.meta}</div></div>
                {!w.previewOnly && <div className="nb-walk-price">{w.price}</div>}
              </div>
            ))}
        </div>
      </div>
    </Phone>
  )
}

/* ───────── NOTIFICATIONS ───────── */
const TODAY = ['2h ago', '3h ago', 'Just now']
const NOTIF_ICON = { reminder: Bell, confirmed: CheckCircle2, new: MapIcon, review: Star }
function Notifications({ go }) {
  const [items, setItems] = useState(notificationsData.map(n => ({ ...n })))
  const [faded, setFaded] = useState(new Set())
  const [leaving, setLeaving] = useState(new Set())
  const [arriving, setArriving] = useState(null)
  const itemsRef = useRef(items)
  itemsRef.current = items
  const sim = useRef(100)
  const touchX = useRef(0)
  useEffect(() => { const t = setTimeout(() => { setFaded(new Set(itemsRef.current.map(n => n.id))); if (LIVE) api.notifications.markAllRead().catch(() => {}) }, 1500); return () => clearTimeout(t) }, [])
  const dismiss = id => {
    if (LIVE) api.notifications.dismiss(id).catch(() => {})
    setLeaving(s => new Set(s).add(id))
    setTimeout(() => setItems(l => l.filter(n => n.id !== id)), 350)
  }
  const simulate = () => {
    const id = ++sim.current
    setItems(l => [{ id, type: 'new', icon: '🗺️', title: 'New walk unlocked in Yelahanka', subtitle: 'Yelahanka Fort Trail · 2.8km · ₹279', time: 'Just now', unread: true }, ...l])
    setArriving(id)
    setTimeout(() => setArriving(null), 400)
  }
  const row = n => (
    <div key={n.id} className={cx('notif-row', leaving.has(n.id) && 'dismissing', arriving === n.id && 'new-arrival')}
      {...press(() => dismiss(n.id), `Dismiss notification: ${n.title}. ${n.subtitle}`)}
      onTouchStart={e => { touchX.current = e.touches[0].clientX }}
      onTouchEnd={e => { if (e.changedTouches[0].clientX - touchX.current > 60) dismiss(n.id) }}>
      <div className="notif-icon-wrap"><Ic i={NOTIF_ICON[n.type] || Bell} size={20} />{n.unread && <div className="notif-unread-dot" style={faded.has(n.id) ? { opacity: 0 } : undefined} />}</div>
      <div className="notif-info"><div className="notif-title">{n.title}</div><div className="notif-subtitle">{n.subtitle}</div></div>
      <div className="notif-time">{n.time}</div>
    </div>
  )
  const isToday = n => (n.today ?? TODAY.includes(n.time))
  const today = items.filter(isToday)
  const earlier = items.filter(n => !isToday(n))
  return (
    <Phone caption="Notifications — unread dots · swipe dismiss">
      <div className="screen">
        <div className="notif-hdr"><div className="back" {...press(() => go('home'))}>← Back</div><h1>Notifications</h1></div>
        <div className="notif-list">
          {!items.length && (
            <div className="empty-state">
              <div className="empty-icon"><Ic i={Bell} size={34} /></div>
              <div className="empty-title">You're all caught up</div>
              <div className="empty-body">Walk reminders, booking confirmations and new walks will show up here.</div>
            </div>
          )}
          {!!today.length && <><div className="notif-group-label">Today</div>{today.map(row)}</>}
          {!!earlier.length && <><div className="notif-group-label">Earlier</div>{earlier.map(row)}</>}
        </div>
        {!LIVE && <button className="notif-sim-btn" onClick={simulate}>+ Simulate new notification arriving</button>}
      </div>
    </Phone>
  )
}

/* ───────── ACTIVE WALK ───────── */
const metres = ([a, b], [c, d]) => distanceMeters(a, b, c, d)
const fmtDist = m => !Number.isFinite(m) ? 'unknown distance' : (m < 1000 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`)
const SPEEDS = [1, 1.25, 1.5, 0.75]
const STORY_SECS = 220   // PLACEHOLDER: every stop's audio is 3:40 until real audio files exist

const pinIcon = (i, state) => L.divIcon({ className: `wmark ${state}`, html: `<span>${i + 1}</span>`, iconSize: [32, 32], iconAnchor: [16, 16] })

// Keep the route fit and centre controls available independently of map size.
function WalkMapActions({ fit, locate, canLocate, expanded, onToggleExpand }) {
  return <>
    <button type="button" className="map-btn map-expand-btn" aria-label={expanded ? 'Collapse map' : 'Expand map'} aria-expanded={expanded} title={expanded ? 'Collapse map' : 'Expand map'} onClick={onToggleExpand}><Ic i={expanded ? Minimize2 : Maximize2} size={19} /></button>
    <div className="map-btns">
    <button type="button" className="map-btn" aria-label="Fit whole route" title="Fit whole route" onClick={fit}><Ic i={MapIcon} size={19} /></button>
    <button type="button" className="map-btn" aria-label="Centre on my location" title="Centre on my location" disabled={!canLocate} onClick={locate}><Ic i={Crosshair} size={19} /></button>
    </div>
  </>
}

// Route-only Leaflet fallback stays usable without WebGL or downloaded tiles.
function RouteOnlyWalkMap({ stops, route, cur, user, locOff, mapStatus, expanded, onToggleExpand }) {
  const reduced = useReducedMotion()
  const el = useRef(null)
  const map = useRef(null)
  const marks = useRef([])
  const me = useRef(null)
  const [tilesOk, setTilesOk] = useState(false)
  const tileUrl = LIVE ? import.meta.env.VITE_ONLINE_TILE_URL : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
  const geometry = mapGeometry(stops, route)
  const fitPoints = geometry.bounds
  const fallback = geometry.source === 'straight'
  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, scrollWheelZoom: false, attributionControl: true, zoomSnap: 0.1, zoomDelta: 0.5, zoomAnimation: !reduced, fadeAnimation: !reduced, markerZoomAnimation: !reduced })
    map.current = m
    // Online fallback is opt-in; offline archives remain preferred.
    if (tileUrl) {
      const tiles = L.tileLayer(tileUrl, { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m)
      let errs = 0
      tiles.on('tileerror', () => { if (++errs >= 3) setTilesOk(false) })
      tiles.on('tileload', () => { errs = 0; setTilesOk(true) })
    }
    // The package is the authority for this walk. Never recalculate its route.
    if (geometry.line.length > 1) {
      const dash = fallback ? '5 8' : null
      L.polyline(geometry.line, { color: '#FFFDF7', weight: 8, opacity: 1, lineJoin: 'round', dashArray: dash, smoothFactor: 0, interactive: false }).addTo(m)
      L.polyline(geometry.line, { className: 'nob-active-route', color: '#3E6B61', weight: 5, opacity: 1, lineJoin: 'round', dashArray: dash, smoothFactor: 0, interactive: false }).addTo(m)
    }
    for (const arrow of routeDirectionMarkers(geometry)) {
      L.marker(arrow.point, {
        icon: L.divIcon({ className:'route-direction-marker', html:`<span style="transform:rotate(${arrow.angle}deg)">▲</span>`, iconSize:[20,20], iconAnchor:[10,10] }),
        interactive:false, keyboard:false, zIndexOffset:-500
      }).addTo(m)
    }
    marks.current = stops.map((s, i) => L.marker(s.coords, { icon: pinIcon(i, 'todo'), keyboard: false, interactive: false }).addTo(m))
    const fitRoute = () => { if (fitPoints.length) m.fitBounds(L.latLngBounds(fitPoints), { padding: [30, 30], maxZoom: 18, animate: false }) }
    fitRoute()
    // the container is sized by flex layout after mount: re-measure and re-fit whenever its size changes
    const ro = new ResizeObserver(() => { m.invalidateSize(); fitRoute() })
    ro.observe(el.current)
    return () => { ro.disconnect(); m.remove(); map.current = null; me.current = null }
  }, [])
  useEffect(() => { marks.current.forEach((mk, i) => { mk.setIcon(pinIcon(i, i < cur ? 'done' : i === cur ? 'now' : 'todo')); mk.setZIndexOffset(i === cur ? 500 : 0) }) }, [cur])
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!user || locOff) { me.current?.remove(); me.current = null; return }
    if (!me.current) me.current = L.marker(user, { icon: L.divIcon({ className: 'wuser', html: '<i></i>', iconSize: [22, 22], iconAnchor: [11, 11] }), keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(m)
    else me.current.setLatLng(user)
  }, [user, locOff])
  const fit = () => map.current && fitPoints.length && map.current.fitBounds(L.latLngBounds(fitPoints), { padding: [30, 30], maxZoom: 18, animate: !reduced })
  const locate = () => map.current && user && map.current.setView(user, 17)
  return (
    <div className="walk-map-live" role="region" aria-label="Walk map" data-map-mode={LIVE ? (tilesOk ? 'online-raster' : 'route-only') : 'prototype'} data-route-source={geometry.source}>
      <div ref={el} className="walk-map-canvas" />
      {LIVE && fallback && <div className="nob-route-fallback" role="status">Straight-line stop guide · not walking directions</div>}
      <div className="walk-map-status">
        {LIVE && <div className="map-chip" role="status">{tilesOk ? <MapPin size={14} aria-hidden="true" /> : <WifiOff size={14} aria-hidden="true" />} <span>{tilesOk ? 'Online street map' : (mapStatus || 'Basemap unavailable · route only')}</span></div>}
        {locOff && <div className="map-chip location-off" role="status"><MapPin size={14} aria-hidden="true" /><span>GPS off · Route only</span></div>}
        {!LIVE && !tilesOk && <div className="map-chip" role="status"><WifiOff size={14} aria-hidden="true" /><span>No map tiles (offline)</span></div>}
      </div>
      <WalkMapActions fit={fit} locate={locate} canLocate={!!user && !locOff} expanded={expanded} onToggleExpand={onToggleExpand} />
    </div>
  )
}


// The vector renderer is lazy-loaded only when a verified, covering archive exists.
function OfflineWalkMap({stops, route, cur, user, locOff, selected, onFailure, expanded, onToggleExpand}) {
  const reduced=useReducedMotion()
  const el=useRef(null), controller=useRef(null)
  const [ready,setReady]=useState(false)
  const geometry=mapGeometry(stops,route)
  useEffect(()=>{
    setReady(false)
    let active=true
    try {
      controller.current=selected.create({container:el.current,release:selected.release,stops,route,cur,user:locOff?null:user,reduced,onFailure:()=>{if(active)onFailure()},onReady:()=>{if(active)setReady(true)}})
    } catch(e) { if(active)onFailure() }
    return ()=>{active=false;controller.current?.destroy();controller.current=null}
  },[selected,stops,route,reduced])
  useEffect(()=>controller.current?.setProgress(cur),[cur,selected])
  useEffect(()=>controller.current?.setUser(locOff?null:user),[user,locOff,selected])
  return <div className="walk-map-live" role="region" aria-label="Walk map" data-map-mode="offline-vector" data-route-source={geometry.source}>
    <div ref={el} className="walk-map-canvas nob-vector-canvas" />
    <div className="walk-map-status">
      <div className="map-chip" role="status"><MapPin size={14} aria-hidden="true"/><span>{ready?'Offline map · labels unavailable':'Opening saved map…'}</span></div>
      {locOff && <div className="map-chip location-off" role="status"><MapPin size={14} aria-hidden="true"/><span>GPS off · Route only</span></div>}
    </div>
    {geometry.source==='straight'&&<div className="nob-route-fallback" role="status">Straight-line stop guide · not walking directions</div>}
    <div className="nob-map-attribution"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> · <a href="https://docs.protomaps.com/basemaps/downloads" target="_blank" rel="noreferrer">Protomaps</a></div>
    <WalkMapActions fit={()=>controller.current?.fit()} locate={()=>controller.current?.locate(user)} canLocate={!!user && !locOff} expanded={expanded} onToggleExpand={onToggleExpand} />
  </div>
}

function WalkMap(props){
  const {stops,route}=props
  const enabled=LIVE&&import.meta.env.VITE_OFFLINE_MAPS!=='false'
  const [selected,setSelected]=useState(null)
  const [status,setStatus]=useState(enabled?'Checking saved map…':'Basemap unavailable · route only')
  useEffect(()=>{
    if(!enabled)return
    const ctl=new AbortController()
    setSelected(null)
    setStatus('Checking saved map…')
    ;(async()=>{
      try{
        const release=await getOfflineMap({points:mapGeometry(stops,route).bounds,signal:ctl.signal})
        if(ctl.signal.aborted)return
        if(!release){setStatus('No covering offline map · route only');return}
        const {createOfflineRenderer}=await import('./offline-map-renderer.js')
        if(!ctl.signal.aborted)setSelected({release,create:createOfflineRenderer})
      }catch(e){if(!ctl.signal.aborted)setStatus('Saved map unavailable · route only')}
    })()
    return ()=>ctl.abort()
  },[enabled,stops,route])
  if(selected)return <OfflineWalkMap {...props} selected={selected} onFailure={()=>{setSelected(null);setStatus('Map graphics unavailable · route only')}} />
  return <RouteOnlyWalkMap {...props} mapStatus={status}/>
}

function WalkPlayer({ walk: w, go, live }) {
  const stops = live ? live.stops : w.stops
  const testing = live?.test === true
  const [gps, setGps] = useState(false)
  const [mapExpanded, setMapExpanded] = useState(false)
  const [cur, setCur] = useState(live ? Math.max(0, Math.min(live.session.stops_visited - 1, stops.length - 1)) : Math.min(1, stops.length - 1))
  const audioRef = useRef(null)
  const [reached, setReached] = useState(()=>new Set([stops[Math.max(0, Math.min((live?.session?.stops_visited||1)-1, stops.length-1))]?.id]))
  const [audioNotice,setAudioNotice]=useState('')
  const [dur, setDur] = useState(live ? 0 : STORY_SECS)
  const [audioDone, setAudioDone] = useState(false)
  const [finishing, setFinishing] = useState(false)
  const [finErr, setFinErr] = useState('')
  const queueRef = useRef([])
  const sealed = useRef(false)
  const curRef = useRef(cur)
  curRef.current = cur
  const stash = (events, completed = false) => addPending(w.id, live.session.id, events, completed, live.sessionVersion, live.owner)
  const persist = (completed = false) => {
    const batch=queueRef.current.slice()
    if(batch.length||completed){stash(batch,completed);queueRef.current.splice(0,batch.length)}
  }
  const queue = (type, stopId) => {
    if (!live||testing||sealed.current)return
    queueRef.current.push({ id: uid(), stopId, type, at: new Date() })
    try{persist()}catch(e){setFinErr(friendlyError(e))}
  }
  const flush = async () => {
    if (!live||testing)return
    persist()
    if(profile.user?.id!==live.owner)return
    return syncPending()
  }
  const {online:questOnline}=useOnline()
  const quests=useQuestProgress({live,api,flush,isCurrent:()=>profile.user?.id===live?.owner,online:questOnline,sealed,storage:typeof localStorage!=='undefined'?localStorage:null,getPending,queueOffline:live&&!testing?(id,body)=>queueOfflineQuest(live,w.id,id,body):null})
  const questStamp=()=>{const data=quests.confirmed.current;return data?.progress.total?{progress:data.progress,quests:(data.pieces??data.quests).map(q=>({id:q.id}))}:null}
  const [user, setUser] = useState(null)
  const [loc, setLoc] = useState('pending')   // pending | ok | denied | unavailable
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [speed, setSpeed] = useState(1)
  const stop = stops[cur]
  const next = stops[cur + 1]
  const last = cur === stops.length - 1
  const atCheckpoint = !live || testing || reached.has(stop.id)
  const total = live ? dur : STORY_SECS
  const ended = live ? audioDone : t >= STORY_SECS
  const currentQuests=quests.data?.quests.filter(q=>q.stop_id===stop.id&&q.stop_visited)??[]
  const unresolved=currentQuests.some(q=>q.outcome===null&&!quests.pending.some(p=>p.questId===q.id))
  const waitingForQuests=quests.enabled&&questOnline&&!quests.data?.unlocked_stop_ids?.includes(stop.id)
  const canContinue=!live||testing||(audioDone&&!waitingForQuests&&!unresolved&&quests.busy!=='submit')

  // live: audio for the current stop, arrival events, geofence, wake lock
  useEffect(() => {
    if (!live) return
    const a = audioRef.current
    if (testing && !live.audio[stop.id]) {
      a.pause(); a.removeAttribute('src'); a.load()
      setT(0); setDur(0); setAudioDone(false); setPlaying(false); return
    }
    if(!atCheckpoint){a.pause();a.removeAttribute('src');a.load();setT(0);setDur(0);setAudioDone(false);setPlaying(false);return}
    a.src = live.audio[stop.id]
    a.playbackRate = speed
    setT(0); setAudioDone(false); setDur(0); setAudioNotice('')
    queue('arrived', stop.id)
    a.play().catch(() => setPlaying(false))
  }, [cur,atCheckpoint])
  // Refresh once narration ends, and retry after an overlapping sync or network loss.
  useEffect(()=>{
    if(!questOnline)return
    quests.refresh()
    if(!audioDone)return
    const timer=setInterval(()=>quests.refresh(),5000)
    return()=>clearInterval(timer)
  },[cur,questOnline,audioDone])
  useEffect(() => {
    if (!live) return
    const tick = setInterval(() => { flush().catch(() => {}) }, 10000)
    const hide = () => { if (document.visibilityState === 'hidden') flush().catch(() => {}) }
    document.addEventListener('visibilitychange', hide)
    return () => { clearInterval(tick); document.removeEventListener('visibilitychange', hide); flush().catch(() => {}); if (audioRef.current) audioRef.current.pause() }
  }, [])
  useEffect(() => {
    if (!live || !navigator.wakeLock) return
    let lock = null
    const get = async () => { try { lock = await navigator.wakeLock.request('screen') } catch (_) {} }
    get()
    const vis = () => { if (document.visibilityState === 'visible') get() }
    document.addEventListener('visibilitychange', vis)
    return () => { document.removeEventListener('visibilitychange', vis); if (lock) lock.release().catch(() => {}) }
  }, [])
  // GPS never advances the player while a story or quest is in progress.
  // Selecting the next checkpoint opens its directions; narration waits for arrival.
  useEffect(()=>{
    if(!live||testing||!user||reached.has(stop.id))return
    if(metres(user,stop.coords)<=Math.max(stop.radius||30,20))
      setReached(old=>new Set([...old,stop.id]))
  },[cur,user,atCheckpoint])
  const confirmArrival=()=>setReached(old=>new Set([...old,stop.id]))

  // walker's position (only if the browser/user allows it)
  useEffect(() => {
    if (!navigator.geolocation) { setLoc('unavailable'); return }
    const id = navigator.geolocation.watchPosition(
      p => { setUser([p.coords.latitude, p.coords.longitude]); setLoc('ok'); setGps(false) },
      e => { if (e.code === 1) setLoc('denied'); else setGps(true) },   // 1 = permission denied: stay quiet, the map just has no "you" dot
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [])
  // simulated audio clock (real audio files would replace this)
  useEffect(() => {
    if (live || !playing || ended) return
    const id = setInterval(() => setT(x => Math.min(STORY_SECS, x + 1)), 1000 / speed)
    return () => clearInterval(id)
  }, [playing, ended, speed])
  useEffect(() => { if (!live && ended) setPlaying(false) }, [ended])

  const seek = v => {
    if (live) {
      const a = audioRef.current
      if (!a || !Number.isFinite(a.duration) || a.duration <= 0) return
      const position = Math.max(0, Math.min(a.duration, v))
      a.currentTime = position; setT(position)
      if (position < a.duration) setAudioDone(false)
    } else setT(Math.max(0, Math.min(STORY_SECS, v)))
  }
  const skip = d => { if (live) seek((audioRef.current?.currentTime || 0) + d); else setT(x => Math.max(0, Math.min(STORY_SECS, x + d))) }
  const goTo = i => { if(quests.operation.current==='submit')return;setCur(i);setT(0);setAudioDone(false);setAudioNotice('');setPlaying(!live) }
  const toggle = () => {
    if (live) {
      if (!atCheckpoint || (testing && !live.audio[stop.id])) return
      const a = audioRef.current
      if (ended) { a.currentTime = 0; setAudioDone(false) }
      if (a.paused || ended) a.play().catch(() => {}); else a.pause()
      return
    }
    if (ended) { setT(0); setPlaying(true) } else setPlaying(p => !p)
  }
  const cycleSpeed = () => setSpeed(v => { const n = SPEEDS[(SPEEDS.indexOf(v) + 1) % SPEEDS.length]; if (live && audioRef.current) audioRef.current.playbackRate = n; return n })
  const finish = async (early = false) => {
    if (testing) return go('preview-complete')
    if (!live) return go('complete')
    if (finishing||quests.operation.current==='submit')return
    const confirmed=quests.confirmed.current
    if(!sealed.current&&!early&&confirmed?.progress.total&&!confirmed.progress.stamp_unlocked && !window.confirm('Some quest stamp pieces are still locked. Finish the walk anyway? Queued answers may be incorrect.'))return
    sealed.current=true
    audioRef.current?.pause()
    setFinishing(true);setFinErr('')
    try {
      // Persist the completion intent BEFORE networking. A lost response can be retried.
      persist(true)
      const summary=await syncPending()
      if(profile.user?.id!==live.owner)return
      if(!summary?.completed)throw Object.assign(new Error('Completion is not confirmed. Retry synchronization.'),{nob:true})
      lastWalk.summary={...summary,quest_stamp:Object.hasOwn(summary,'quest_stamp')?summary.quest_stamp:questStamp()}
      go('complete')
    } catch(e) {
      if(isNetworkError(e)){
        const p=getPending()
        if(p?.completed&&p.tourId===w.id){
          lastWalk.summary={tour_id:w.id,stops_visited:Math.min(stops.length,Math.max(live.session.stops_visited||0,curRef.current+1)),stop_count:stops.length,distance_km:String(w.distance||'').replace(/[^\d.]/g,'')||'–',duration_min:String(w.duration||'').replace(/[^\d]/g,'')||'–',avg_rating:null,liked:false,my_rating:null,offline:true,quest_stamp:questStamp()}
          go('complete');return
        }
      }
      setFinErr(friendlyError(e,"We couldn't finish the walk. Saved progress is retained; try again."));setFinishing(false)
    }
  }
  const endEarly = () => {
    if(quests.operation.current==='submit')return
    if (live && !testing && !window.confirm('End the walk now? It will be marked complete and cannot be walked again. Unfinished quests will remain locked.')) return
    finish(true)
  }
  const toNext = next ? metres(user || stop.coords, next.coords) : 0

  return (
    <Phone caption="Active walk">
      <div className={cx('screen walk-hc walk-player', mapExpanded && 'map-expanded')}>
        {live && <audio ref={audioRef} preload="auto"
          onTimeUpdate={e => setT(e.currentTarget.currentTime)}
          onLoadedMetadata={e => { if (Number.isFinite(e.currentTarget.duration)) setDur(e.currentTarget.duration) }}
          onPlay={() => { setPlaying(true); queue('audio_started', stop.id) }}
          onPause={() => setPlaying(false)}
          onError={() => { if(testing) { setPlaying(false); setDur(0) } }}
          onEnded={e => {
            const a=e.currentTarget
            setPlaying(false)
            // Seeking straight to the end does not unlock an unheard story.
            let heard=0;for(let i=0;i<a.played.length;i++)heard+=a.played.end(i)-a.played.start(i)
            if(!testing&&(!Number.isFinite(a.duration)||heard<a.duration*.9)){
              setAudioNotice('Listen to at least 90% of the story to unlock its quests.');return
            }
            setAudioDone(true);setAudioNotice('');queue('audio_finished',stop.id)
          }} />}
        <div className="walk-hdr"><h1 className="wname">{w.t}</h1><span className="wpill">Stop {cur + 1} of {stops.length}</span></div>
        {live&&!testing&&<PartyStatus api={api} live={live}/>}
        {testing && <div className="preview-notice">Local rehearsal · Progress will not be saved as a real walk</div>}
        {gps && <div className="gps-banner show" role="status"><Ic i={WifiOff} size={15} /> GPS signal lost · Location updates paused</div>}
        <WalkMap stops={stops} route={live?.route} cur={cur} user={user} locOff={loc === 'denied' || loc === 'unavailable'} expanded={mapExpanded} onToggleExpand={() => setMapExpanded(e => !e)} />
        <div className="walk-line-wrap">
          <div className="walk-line-track" role="list" aria-label="Walk progress">
            {stops.map((_, i) => (
              <Fragment key={i}>
                {i > 0 && <div className="wl-line" aria-hidden="true"><div className="wl-line-fill" style={{ width: i <= cur ? '100%' : '0%' }} /></div>}
                <div className="wl-stop" role="listitem" aria-current={i === cur ? 'step' : undefined} aria-label={`Stop ${i + 1}, ${i < cur ? 'completed' : i === cur ? 'current' : 'upcoming'}`}><div className={cx('wl-dot', i < cur && 'visited', i === cur && 'active')} /><div className={cx('wl-num', i < cur && 'visited', i === cur && 'active')}>{String(i + 1).padStart(2, '0')}</div></div>
              </Fragment>
            ))}
          </div>
        </div>
        <div className="audio-card">
          <div className="walk-audio-meta">
            <div className={cx('audio-stop-label nob-audio-state', playing && !ended && 'is-playing')} role="status" aria-live="polite">{ended ? 'Story finished' : playing ? 'Now playing' : 'Paused'}</div>
            <button type="button" className="pl-btn speed" aria-label={`Playback speed ${speed} times. Change speed`} onClick={cycleSpeed}>{speed}×</button>
          </div>
          <h2 key={cur} className="audio-stop-name">{stop.n}</h2>
          {!atCheckpoint&&<div className="checkpoint-arrival"><p>Reach this checkpoint to unlock its story.</p>{(ALLOW_SKIP||loc==='denied'||loc==='unavailable')&&<button type="button" className="btn-ghost" onClick={confirmArrival}>I'm at this checkpoint</button>}</div>}
          {audioNotice&&<p role="status" className="quest-caption">{audioNotice}</p>}
          {testing && !live.audio[stop.id] && <p role="status">Audio not uploaded yet. You can continue to the next stop.</p>}
          <AudioWaveform current={t} duration={total} playing={playing && !ended} onSeek={seek} />
          <div className="player-row">
            <button type="button" className="pl-btn" aria-label="Back 15 seconds" onClick={() => skip(-15)}><Ic i={RotateCcw} size={26} /><b>15</b></button>
            <button type="button" className="play-btn big" disabled={!atCheckpoint||(testing && !live.audio[stop.id])} aria-label={playing && !ended ? 'Pause' : ended ? 'Replay' : 'Play'} onClick={toggle}><Ic i={playing && !ended ? Pause : Play} size={30} /></button>
            <button type="button" className="pl-btn" aria-label="Forward 15 seconds" onClick={() => skip(15)}><Ic i={RotateCw} size={26} /><b>15</b></button>
          </div>
        </div>
        {live&&!testing&&<QuestPanel controller={quests} live={live} walk={w} cur={cur} online={questOnline} audioDone={audioDone} finishing={finishing||sealed.current}/>}
        <div className="next-stop-hint">
          {live&&!testing&&!canContinue&&<p className="quest-caption">{!audioDone?'Finish the story to continue.':waitingForQuests?'Checking for quests…':'Complete or skip this checkpoint’s quests to continue.'}</p>}
          {last ? (
            <>
              <div className="nsh-label">Last stop</div>
              <div className="nsh-name">You've reached the end of the route</div>
              <button type="button" className="next-btn" onClick={()=>finish()} disabled={finishing||!canContinue}>{finishing ? 'Finishing…' : 'Finish walk'} <Ic i={ChevronRight} size={18} /></button>
            </>
          ) : (
            <>
              <div className="nsh-label">Up next · Stop {String(cur + 2).padStart(2, '0')}</div>
              <div className="nsh-name">{next.n}</div>
              <div className="nsh-dist"><Ic i={Footprints} size={15} /><span>Approx. {fmtDist(toNext)} {user ? 'from you' : 'from this stop'}</span></div>
              <button type="button" className="next-btn" onClick={() => goTo(cur + 1)} disabled={!canContinue}>Next stop <Ic i={ChevronRight} size={18} /></button>
            </>
          )}
        </div>
        {finErr && <div className="pay-error" role="alert" style={{ margin: '0 16px 8px' }}><span>{finErr}</span></div>}
        {!live && <button className="gps-demo-btn" onClick={() => setGps(g => !g)}>⚡ Demo: Toggle GPS lost banner</button>}
        <button className="end-walk-btn" onClick={endEarly} disabled={finishing||quests.busy==='submit'}>End walk early</button>
      </div>
    </Phone>
  )
}

/* ───────── GO TO THE START ───────── */
// Before a walk begins: directions to the first stop; the Start button appears once the walker is there.
const ALLOW_SKIP = import.meta.env.DEV || import.meta.env.VITE_ALLOW_SKIP_START === 'true'
function StartGate({ walk: w, stop, onStart, go }) {
  const reduced = useReducedMotion()
  const el = useRef(null)
  const map = useRef(null)
  const me = useRef(null)
  const road = useRef(null)
  const lastKey = useRef('')
  const [user, setUser] = useState(null)
  const [acc, setAcc] = useState(0)
  const [loc, setLoc] = useState('pending')   // pending | ok | denied | unavailable
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [roadM, setRoadM] = useState(null)
  const need = Math.max(stop.radius || 30, 20)
  const measured = user ? metres(user, stop.coords) : NaN
  const dist = Number.isFinite(measured) ? measured : null
  const arrived = dist != null && dist <= need + Math.min(acc || 0, 25)

  useEffect(() => {
    const m = L.map(el.current, { zoomControl: false, scrollWheelZoom: false, attributionControl: true, zoomAnimation: !reduced, fadeAnimation: !reduced, markerZoomAnimation: !reduced }).setView(stop.coords, 16)
    map.current = m
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>' }).addTo(m)
    L.circle(stop.coords, { radius: need, color: '#E8845F', weight: 1, fillOpacity: .15 }).addTo(m)
    L.marker(stop.coords, { icon: pinIcon(0, 'now'), keyboard: false, interactive: false }).addTo(m)
    const ro = new ResizeObserver(() => m.invalidateSize())
    ro.observe(el.current)
    return () => { ro.disconnect(); m.remove(); map.current = null; me.current = null; road.current = null }
  }, [])

  useEffect(() => {
    if (!navigator.geolocation) { setLoc('unavailable'); return }
    const id = navigator.geolocation.watchPosition(
      p => { setUser([p.coords.latitude, p.coords.longitude]); setAcc(p.coords.accuracy || 0); setLoc('ok') },
      e => setLoc(e.code === 1 ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [])

  // show the walker, and the way to the start along the streets (re-asked only after moving ~100 m)
  useEffect(() => {
    const m = map.current
    if (!m || !user) return
    if (!me.current) {
      me.current = L.marker(user, { icon: L.divIcon({ className: 'wuser', html: '<i></i>', iconSize: [22, 22], iconAnchor: [11, 11] }), keyboard: false, interactive: false, zIndexOffset: 1000 }).addTo(m)
      m.fitBounds(L.latLngBounds([user, stop.coords]), { padding: [40, 40] })
    } else me.current.setLatLng(user)
    if (!road.current) road.current = L.polyline([user, stop.coords], { color: '#E8845F', weight: 4, dashArray: '2 8', lineCap: 'round' }).addTo(m)
    if (arrived) { road.current.setLatLngs([]); return }   // you are there: no line needed
    const key = user[0].toFixed(3) + ',' + user[1].toFixed(3)
    if (key === lastKey.current) return
    lastKey.current = key
    let stale = false
    walkRoute([user, stop.coords]).then(r => {
      if (stale || !road.current) return
      if (r) { road.current.setLatLngs(r.line); road.current.setStyle({ dashArray: null }); setRoadM(r.distance) }
      else { road.current.setLatLngs([user, stop.coords]); setRoadM(null) }
    })
    return () => { stale = true }
  }, [user])

  const begin = async () => { setBusy(true); setErr(''); try { await onStart() } catch (e) { setErr(friendlyError(e)); setBusy(false) } }
  const away = roadM != null ? roadM : dist
  const mins = away != null ? Math.max(1, Math.round(away / 80)) : null
  const fit = () => map.current && (user ? map.current.fitBounds(L.latLngBounds([user, stop.coords]), { padding: [40, 40] }) : map.current.setView(stop.coords, 16))
  const dir = `https://www.google.com/maps/dir/?api=1&destination=${stop.coords[0]},${stop.coords[1]}&travelmode=walking`
  const manual = loc === 'denied' || loc === 'unavailable'
  return (
    <Phone caption="Head to the start">
      <div className="screen walk-hc">
        <div className="walk-hdr"><span className="wname">{w.t}</span><span className="wpill">Stop 1</span></div>
        <div className="walk-map-live" role="region" aria-label="Map to the starting point">
          <div ref={el} className="walk-map-canvas" />
          <div className="map-btns"><button type="button" className="map-btn" aria-label="Show me and the start" onClick={fit}><Ic i={Crosshair} size={18} /></button></div>
        </div>
        <div className="next-sheet" style={{ padding: '14px 18px' }}>
          <div className="nsh-label">{arrived ? "YOU'VE ARRIVED" : 'HEAD TO THE STARTING POINT'}</div>
          <div className="nsh-name">{stop.n}</div>
          <div className="nsh-dist" role="status">
            {arrived ? 'You are at the start. Put your headphones in and begin when you are ready.'
              : loc === 'pending' ? 'Finding your location…'
              : manual ? (loc === 'denied' ? 'Location is off, so we cannot see where you are.' : 'We cannot get your location right now.')
              : away == null ? 'Distance unavailable. Check your location and the starting pin.'
              : `${fmtDist(away)} away · about ${mins} min on foot${roadM == null ? ' (straight line)' : ''}`}
          </div>
          {err && <div className="pay-error" role="alert" style={{ margin: '8px 0 0' }}><span>{err}</span></div>}
          {arrived
            ? <button type="button" className="next-btn" onClick={begin} disabled={busy}>{busy ? 'Starting…' : 'Start walk'} <Ic i={ChevronRight} size={18} /></button>
            : <>
                <a className="btn-ghost" href={dir} target="_blank" rel="noreferrer" style={{ display: 'block', textAlign: 'center', marginTop: 8, padding: '10px', textDecoration: 'none' }}>Open walking directions in Google Maps</a>
                {manual && <button type="button" className="next-btn" onClick={begin} disabled={busy}>{busy ? 'Starting…' : "I'm at the start"} <Ic i={ChevronRight} size={18} /></button>}
                {ALLOW_SKIP && !manual && <button type="button" className="end-walk-btn" style={{ margin: '8px 0 0', width: '100%' }} onClick={begin} disabled={busy}>Testing only: start without being here</button>}
              </>}
        </div>
        <button type="button" className="end-walk-btn" onClick={() => go('bookings')}>Not now</button>
      </div>
    </Phone>
  )
}

function RehearsalWalk({walk:w, go}) {
  if (!w.testStops?.length) return <Phone caption="Test walk"><div className="screen detail-screen"><div className="preview-notice">No stops have been saved in Admin yet.</div><button className="btn-primary" onClick={()=>go('walk-detail')}>Back to walk</button></div></Phone>
  const audio=Object.fromEntries(w.testStops.filter(s=>s.audioUrl).map(s=>[s.id,api.mediaUrl(s.audioUrl)]))
  return <WalkPlayer walk={w} live={{test:true,stops:w.testStops,audio,session:{stops_visited:0},route:w.testRoute}} go={go}/>
}
function RehearsalComplete({go}) {
  return <Phone caption="Rehearsal complete"><div className="screen complete-screen"><h1>Test walk complete</h1><p>No payment, booking or real progress was recorded.</p><button className="btn-primary" onClick={()=>go('walk-detail')}>Back to walk</button></div></Phone>
}

function Walk({ walk: w, go }) {
  const [st, setSt] = useState(LIVE ? { s: 'loading', msg: 'Preparing your walk…' } : { s: 'demo' })
  const [tryN, setTryN] = useState(0)
  const ownedAudio = useRef(null)
  useEffect(() => () => releaseAudio(ownedAudio.current), [])
  // New sessions must be authorized online. Only previously authorized
  // sessions may resume without a connection.
  const begin = async (candidate,audio,owner) => {
    let session
    const pending=getPending()
    if(pending&&pending.tourId!==w.id)throw Object.assign(new Error('Reconnect and sync your previous walk before starting another.'),{nob:true})
    if(pending?.completed)throw Object.assign(new Error('This walk has a pending completion. Reconnect to synchronize it.'),{nob:true})
    const known=Object.hasOwn(candidate,'sessionVersion')
    const requested=known?candidate.sessionVersion:(candidate.contentVersion??null)
    try{
      session=await api.sessions.start(w.id,requested)
      if(profile.user?.id!==owner)return
      const version=session.content_version??null
      // Existing legacy sessions remain unpinned; never fabricate a version.
      if(version!==null&&version!==candidate.contentVersion)throw Object.assign(new Error('Download the authorized session version again before resuming.'),{nob:true})
      if(known&&version!==candidate.sessionVersion)throw Object.assign(new Error('Session version changed. Contact support.'),{nob:true})
      checkSession(session,{tourId:w.id,sessionId:candidate.sessionId,contentVersion:version})
      candidate=savePackage(w.id,{...candidate,sessionVersion:version},session,owner)
    }catch(e){
      if(!isNetworkError(e))throw e
      if(!candidate.sessionId||!known)throw Object.assign(new Error('Connect to the internet once to authorize this walk before starting.'),{nob:true})
      session={id:candidate.sessionId,tour_id:w.id,content_version:candidate.sessionVersion,stops_visited:candidate.stops_visited||0,offline:true}
    }
    if(profile.user?.id!==owner)return
    const p=getPending()
    if(p&&p.tourId===w.id){
      if(p.sessionId&&p.sessionId!==session.id||(p.contentVersion??null)!==(session.content_version??null))throw Object.assign(new Error('Saved progress belongs to another session or version. Contact support.'),{nob:true})
      const arrivals=new Set(p.events.filter(e=>e.type==='arrived').map(e=>e.stopId))
      const last=candidate.stops.reduce((n,s,i)=>arrivals.has(s.id)?Math.max(n,i+1):n,0)
      session={...session,stops_visited:Math.max(session.stops_visited||0,last,candidate.stops_visited||0)}
    }
    setSt({s:(!session.offline&&session.content_version!=null&&!session.stops_visited?'party':'ready'),live:{stops:candidate.stops,audio,session,owner,sessionVersion:session.content_version??null,contentVersion:candidate.contentVersion??null,route:candidate.route??null}})
  }
  useEffect(() => {
    if (!LIVE) return
    let dead = false
    releaseAudio(ownedAudio.current); ownedAudio.current = null
    setSt({ s: 'loading', msg: 'Preparing your walk…' })
    ;(async () => {
      try {
        const owner = profile.user?.id
        if (!owner) throw Object.assign(new Error('Sign in before downloading a walk.'), { nob: true })
        const saved = loadPackage(w.id), pending = getPending()
        if(pending && (pending.tourId!==w.id || pending.completed))throw Object.assign(new Error('A walk has unsynchronized progress or completion. Reconnect before continuing.'),{nob:true})
        let fresh = null
        try {
          fresh = normalizeDownload(w.id, await api.tours.package(w.id))
        } catch (e) {
          if (!(isNetworkError(e) && saved)) throw e
        }
        if (dead || profile.user?.id !== owner) return
        const candidate = pickDownload(fresh, saved, pending, w.id)
        const {saved: next,audio} = await stageDownload(candidate, {
          prepare: c => prepareAudio(c.stops, (i,n) => { if (!dead) setSt({ s: 'loading', msg: `Downloading audio… ${i} of ${n}` }) }, {owner,tourId:w.id,contentVersion:c.contentVersion}),
          commit: c => savePackage(w.id,c,null,owner),
          isCurrent: () => !dead && profile.user?.id === owner,
          release: releaseAudio,
        })
        if (dead || profile.user?.id !== owner) { releaseAudio(audio); return }
        ownedAudio.current = audio
        const resuming = Boolean(next.sessionId || next.stops_visited > 0 || pending?.tourId===w.id || bookingsData.upcoming.some(b => b.tourId === w.id && b.walkStatus === 'in_progress'))
        if (resuming) await begin(next, audio, owner)
        else setSt({ s: 'gate', candidate: next, audio, owner })
      } catch (e) { if (!dead) setSt({ s: 'error', e }) }
    })()
    return () => { dead = true }
  }, [w.id, tryN])
  if (st.s === 'gate') return <StartGate walk={w} stop={st.candidate.stops[0]} go={go} onStart={() => begin(st.candidate, st.audio, st.owner).catch(e => { setSt({ s: 'error', e }) })} />
  if (st.s === 'demo') return <WalkPlayer walk={w} go={go} />
  if (st.s === 'party') return <Phone caption="Walk together"><div className="screen"><PartyLobby api={api} live={st.live} walk={w} onStart={()=>setSt(old=>({...old,s:'ready'}))}/></div></Phone>
  if (st.s === 'ready') return <WalkPlayer walk={w} go={go} live={st.live} />
  const e = st.e
  const info = st.s === 'error' && (
    e && e.code === 'BOUND_TO_OTHER_DEVICE' ? ['This walk is on another device', 'Open My Bookings and choose "Use on this device" to move it here.', ['Go to bookings', () => go('bookings')]]
    : e && e.code === 'TOUR_NOT_OWNED' ? ['Get this walk first', 'You need to buy this walk before you can start it.', ['Back to walks', () => go('explore')]]
    : e && e.code === 'TOUR_ALREADY_COMPLETED' ? ["You've already walked this one", 'Each walk can be completed once. See your stamp in the passport.', ['Open passport', () => go('passport')]]
    : ["We couldn't start the walk", friendlyError(e), ['Try again', () => setTryN(n => n + 1)]])
  return (
    <Phone caption="Active walk">
      <div className="screen" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
        {st.s === 'loading'
          ? <div role="status">{st.msg}</div>
          : <div className="empty-state"><div className="empty-title">{info[0]}</div><div className="empty-body">{info[1]}</div><button className="btn-ghost empty-cta" style={{ width: 'auto', padding: '9px 18px', fontSize: 13 }} onClick={info[2][1]}>{info[2][0]}</button><button type="button" className="btn-ghost empty-cta" style={{ width: 'auto', padding: '9px 18px', fontSize: 13, marginTop: 10 }} onClick={() => go('home')}>Back to home</button></div>}
      </div>
    </Phone>
  )
}

/* ───────── COMPLETE ───────── */
function Complete({ walk: w, go, toPassport }) {
  const [sm,setSummary]=useState(()=>LIVE && lastWalk.summary?.tour_id===w.id ? lastWalk.summary : null)
  useEffect(()=>{
    if(!LIVE)return
    const changed=()=>{const next=lastWalk.summary;if(next?.tour_id===w.id)setSummary(next)}
    window.addEventListener('nob-walk-synced',changed);changed()
    return()=>window.removeEventListener('nob-walk-synced',changed)
  },[w.id])
  const [liked, setLiked] = useState(!!(sm && sm.liked))
  const [myRating, setMyRating] = useState(sm ? sm.my_rating : null)
  const [commenting, setCommenting] = useState(false)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [feedbackBusy, setFeedbackBusy] = useState(false)
  const feedbackLock = useRef(false)
  const [celebrating, setCelebrating] = useState(false)
  const celebrationRef = useRef(null)
  const reducedMotion = useReducedMotion()
  const newStamp = shouldCelebrateStamp({ live: LIVE, walk: w, summary: sm })
  const passport = () => toPassport(newStamp)
  useDialog(celebrationRef, celebrating, passport)
  const act = async fn => {
    if (feedbackLock.current) return
    feedbackLock.current = true
    setFeedbackBusy(true); setNote('')
    try { await fn() } catch (e) { setNote(friendlyError(e)) }
    finally { feedbackLock.current = false; setFeedbackBusy(false) }
  }
  const rate = n => act(async () => { await api.social.rate(w.id, n); setMyRating(n) })
  const toggleLike = () => act(async () => { if (liked) await api.social.unlike(w.id); else await api.social.like(w.id); setLiked(!liked) })
  const sendComment = () => act(async () => { if (!text.trim()) return; await api.social.comment(w.id, text.trim()); setText(''); setCommenting(false); setNote('Thanks for your comment.') })
  return (
    <Phone caption="Walk complete" overlay={celebrating && (
      <StampCelebration slug={w.neighbourhood} name={w.tag || w.t}
        dialogRef={celebrationRef} reducedMotion={reducedMotion} onPassport={passport} />
    )}>
      <div className="screen" aria-hidden={celebrating || undefined} inert={celebrating ? '' : undefined}>
        <div className="complete-screen">
          <div className="complete-stamp"><div className="stamp-word">WALKED</div><div className="stamp-icon"><CheckCircle2 size={26} strokeWidth={1.5} aria-hidden="true" /></div></div>
          <div className="display" style={{ fontSize: 24, fontWeight: 800, marginBottom: 4 }}>Walk complete.</div>
          <div style={{ fontSize: 13, color: 'var(--text-soft)', lineHeight: 1.5, marginBottom: 18 }}>
            {w.t}<br />
            <span style={{ ...mono, fontSize: 11 }}>{sm?.offline ? 'Saved on this device · sync pending' : 'Tour locked · purchased once'}</span>
          </div>
          {sm?.quest_stamp&&<QuestStamp data={sm.quest_stamp} slug={w.neighbourhood} label="Last confirmed quest stamp"/>}
          <div className="complete-stats">
            {(sm ? [[`${sm.stops_visited}/${sm.stop_count}`, 'Stops'], [`${sm.distance_km??'–'}${sm.distance_km==null?'':' km'}`, 'Route distance'], [`${sm.duration_min??'–'}${sm.duration_min==null?'':' min'}`, 'Guide estimate'], [sm.avg_rating == null ? '–' : Number(sm.avg_rating).toFixed(1) + ' ★', 'Avg rating']] : [[String(w.stops.length), 'Stops'], [w.distance.replace(' ', ''), 'Walked'], [w.duration.replace(' min', 'm'), 'Duration'], [w.rating + ' ★', 'Avg rating']]).map(([v, k]) => <div className="cstat" key={k}><div className="cv">{v}</div><div className="ck">{k}</div></div>)}
          </div>
          {LIVE&&<AchievementPostcard summary={sm} walk={w}/>}
          <div className="lc-row">
            <button className={cx('lc-btn', liked && 'liked')} disabled={feedbackBusy} onClick={LIVE ? toggleLike : () => setLiked(l => !l)}><Ic i={Heart} size={15} /> {liked ? 'Liked' : 'Like'}</button>
            <button className="lc-btn" onClick={() => LIVE && setCommenting(c => !c)}><Ic i={MessageCircle} size={15} /> Comment</button>
          </div>
          {LIVE && (
            <div style={{ marginBottom: 14 }}>
              <div role="radiogroup" aria-label="Rate this walk" style={{ display: 'flex', gap: 4, justifyContent: 'center', marginBottom: 8 }}>
                {[1, 2, 3, 4, 5].map(n => (
                  <button key={n} type="button" role="radio" aria-checked={myRating === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} disabled={feedbackBusy} onClick={() => rate(n)}
                    style={{ background: 'none', border: 0, fontSize: 28, lineHeight: 1, minWidth: 44, minHeight: 44, cursor: 'pointer', color: myRating >= n ? 'var(--rust)' : 'var(--text-soft)' }}>{myRating >= n ? '★' : '☆'}</button>
                ))}
              </div>
              {commenting && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <input className="field" aria-label="Your comment" placeholder="Share a thought about this walk" maxLength={500} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && sendComment()} />
                  <button className="btn-primary" style={{ width: 'auto', padding: '0 16px' }} disabled={feedbackBusy} onClick={sendComment}>Send</button>
                </div>
              )}
              {note && <div className="pay-error" role="status" style={{ marginTop: 8 }}><span>{note}</span></div>}
            </div>
          )}
          <button className="btn-primary" disabled={feedbackBusy} onClick={() => newStamp ? setCelebrating(true) : toPassport(false)} style={{ marginBottom: 8 }}>{newStamp ? 'View your new stamp' : 'View your passport'}</button>
          <button className="btn-ghost" onClick={() => go('home')}>Back to home</button>
        </div>
      </div>
    </Phone>
  )
}

/* ───────── PROFILE ───────── */
function Profile({ go, toPassport }) {
  const [initial, setInitial] = useState(LIVE && profile.user ? ((profile.user.full_name || profile.user.email || '?')[0]).toUpperCase() : 'P')
  const [saveMsg, setSaveMsg] = useState('')
  const save = async patch => {
    if (!LIVE) return
    try { profile.user = await api.me.update(patch); setSaveMsg('Saved') } catch (e) { setSaveMsg(friendlyError(e, "We couldn't save that.")) }
  }
  const st = LIVE && profile.stats ? [[String(profile.stats.walks_completed), 'Walks'], [String(profile.stats.distance_km), 'km'], [String(profile.stats.reviews_count), 'Reviews']] : [['7', 'Walks'], ['14.2', 'km'], ['3', 'Reviews']]
  const entry = (icon, title, sub, onClick) => (
    <div className="profile-entry-row" {...press(onClick, sub ? `${title}, ${sub}` : title)}>
      <div className="sleft"><span className="sicon">{icon}</span><div><div className="stitle">{title}</div>{sub && <div className="ssub" style={{ fontSize: 11, color: 'var(--text-soft)' }}>{sub}</div>}</div></div>
      <span className="sarrow" style={{ fontSize: 14, color: 'var(--text-soft)' }}>›</span>
    </div>
  )
  return (
    <Phone tab="profile" go={go} caption="Profile (→ Passport entry)">
      <div className="screen">
        <div className="profile-hero"><h1>Your Profile</h1></div>
        <div style={{ position: 'relative' }}><div className="avatar-ring" role="img" aria-label={`Profile picture, initial ${initial}`}>{initial}<div className="avatar-edit"><Ic i={Pencil} size={13} /></div></div></div>
        <div className="profile-stats">
          {st.map(([v, k]) => <div className="pstat" key={k}><div className="pv">{v}</div><div className="pk">{k}</div></div>)}
        </div>
        <div className="pform">
          <Field label="Full name" placeholder="Priya Sharma" autoComplete="name" defaultValue={LIVE && profile.user ? profile.user.full_name || '' : undefined} onBlur={e => save({ fullName: e.target.value.trim() })} onChange={e => setInitial(e.target.value.trim()[0] ? e.target.value.trim()[0].toUpperCase() : '?')} />
          <Field label="Username" placeholder="@priya_walks" autoComplete="username" defaultValue={LIVE && profile.user && profile.user.username ? '@' + profile.user.username : undefined} onBlur={e => e.target.value.trim() && save({ username: e.target.value.trim() })} />
          <Field label="Email address" type="email" placeholder="priya@email.com" autoComplete="email" readOnly={LIVE} defaultValue={LIVE && profile.user ? profile.user.email : undefined} />
          {saveMsg && <div className="pay-error" role="status" style={{ marginTop: 8 }}><span>{saveMsg}</span></div>}
        </div>
        {entry(<Ic i={BookOpen} />, 'My Passport', `${passportSlots.filter(x => x.collected).length} of ${passportSlots.length} stamps collected`, () => toPassport(false))}
        {entry(<Ic i={Ticket} />, 'My Bookings', null, () => go('bookings'))}
        {entry(<Ic i={SettingsIcon} />, 'Settings', 'Privacy, location, legal', () => go('settings'))}
        {entry(<Ic i={BookOpen} />, 'Replay intro', null, () => go('about'))}
        <div className="tab-spacer" />
      </div>
    </Phone>
  )
}

/* ───────── SETTINGS ───────── */
function Toggle({ on: init, label, onChange }) {
  const [on, setOn] = useState(!!init)
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={cx('toggle', on && 'on')} onClick={() => { const n = !on; setOn(n); if (onChange) onChange(n) }} />
}
const Row = ({ icon, title, sub, danger, right, onClick, expanded }) => (
  <div className={cx('srow', danger && 'danger')} {...(onClick ? press(onClick, sub ? `${title}, ${sub}` : title) : {})} aria-expanded={expanded}>
    <div className="sleft"><span className="sicon">{icon}</span><div><div className="stitle">{title}</div>{sub && <div className="ssub">{sub}</div>}</div></div>
    {right || <span className="sarrow" style={danger ? { color: 'var(--error)' } : undefined}>›</span>}
  </div>
)
function Settings({ go }) {
  const [credits, setCredits] = useState(false)
  const [photos,setPhotos]=useState(false)
  const [msg, setMsg] = useState('')
  const pref = patch => { if (LIVE) api.me.preferences(patch).then(u => { profile.user = u }).catch(e => setMsg(friendlyError(e))) }
  const signOut = async () => { try { if (LIVE) await api.auth.logout() } catch (_) {} clearUserData(); go('splash') }
  const exportData = async () => { if (!LIVE) return; try { downloadJson(await api.me.exportData(), 'nob-my-data.json'); setMsg('Your data was downloaded.') } catch (e) { setMsg(friendlyError(e)) } }
  const deleteAccount = async () => {
    if (!LIVE) return
    if (!window.confirm('Delete your account? This is permanent and cannot be undone.')) return
    try { await api.me.deleteAccount(); clearUserData(); go('splash') } catch (e) { setMsg(friendlyError(e)) }
  }
  return (
    <Phone caption="Settings">
      <div className="screen">
        <div className="settings-hero"><div className="back" {...press(() => go('profile'))}>← Profile</div><h1>Settings</h1></div>
        {msg && <div className="pay-error" role="status" style={{ margin: '0 16px 10px' }}><span>{msg}</span></div>}
        <div className="settings-section">
          <h2>Location</h2>
          <Row icon={<Ic i={MapPin} />} title="GPS tracking" sub="Required for audio triggers" right={<Toggle on label="GPS tracking" />} />
          <Row icon={<Ic i={Bell} />} title="Notifications" sub="Walk reminders & updates" right={<Toggle label="Notifications" on={LIVE ? !!(profile.user && profile.user.notifications_enabled) : false} onChange={n => pref({ notificationsEnabled: n })} />} />
        </div>
        {LIVE && import.meta.env.VITE_OFFLINE_MAPS !== 'false' && <OfflineMapSettings />}
        <div className="settings-section" style={{ marginTop: 12 }}>
          <h2>Privacy &amp; Preferences</h2>
          <Row icon={<Ic i={BarChart3} />} title="Analytics sharing" sub="Help improve the app (opt-in)" right={<Toggle label="Analytics sharing" on={LIVE ? !!(profile.user && profile.user.analytics_opt_in) : false} onChange={n => pref({ analyticsOptIn: n })} />} />
          <Row icon={<Ic i={Download} />} title="Download my data" onClick={exportData} />
          {LIVE&&<Row icon={<Ic i={Lock}/>} title="My quest photos" sub="View or delete private keepsakes" expanded={photos} onClick={()=>setPhotos(x=>!x)} right={<span className="sarrow" aria-hidden="true">{photos?"⌄":"›"}</span>}/>}
          {LIVE&&photos&&<MyQuestPhotos api={api}/>}
          <Row icon={<Ic i={Trash2} />} title="Delete my account" sub="Permanent. Cannot be undone" danger onClick={deleteAccount} />
        </div>
        <div className="settings-section" style={{ marginTop: 12 }}>
          <h2>Legal</h2>
          <Row icon={<Ic i={FileText} />} title="Terms & conditions" />
          <Row icon={<Ic i={Lock} />} title="Privacy policy" />
          <Row icon={<Ic i={Wallet} />} title="Refund policy" sub="Full refund if walk not started" />
          <Row icon={<Ic i={Mail} />} title="Data grievance officer" sub="grievance@nob.app" />
          <Row icon={<Ic i={Info} />} title="About NoB" sub="Version 1.1.0" />
          <Row icon={<Ic i={Info} />} title="Photo credits" sub="Local photos and Wikipedia" expanded={credits} onClick={() => setCredits(c => !c)}
            right={<span className="sarrow" aria-hidden="true">{credits ? '⌄' : '›'}</span>} />
          {credits && (
            <div className="credits">
              <p>Local neighbourhood photos are credited below. Images are resized or cropped in the app; the original photo licences apply.</p>
              {Object.entries(LOCAL_PHOTO_CREDITS).map(([slug, credit]) => (
                <div key={slug} className="credits-group">
                  <b>{credit.name}</b>
                  <p>{credit.author} · <a href={credit.licenseUrl} target="_blank" rel="noopener noreferrer">{credit.license}</a></p>
                  <a href={credit.source} target="_blank" rel="noopener noreferrer">{credit.title}</a>
                </div>
              ))}
              <p>Additional gallery images may load from Wikipedia. See the article's photo file page for author and licence details.</p>
              {betaNeighbourhoods(neighbourhoods, walks, LIVE).filter(nb => WIKI[nb.slug]).map(nb => (
                <div key={nb?.slug} className="credits-group">
                  <b>{nb.name}</b>
                  <ul>{[...new Set(WIKI[nb.slug] || [])].map(t => <li key={t}><a href={`https://en.wikipedia.org/wiki/${encodeURIComponent(t)}`} target="_blank" rel="noopener noreferrer">{t.replace(/_/g, ' ')}</a></li>)}</ul>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="settings-section" style={{ marginTop: 12 }}>
          <h2>Account</h2>
          <Row icon={<Ic i={LogOut} />} title="Log out" danger onClick={signOut} />
        </div>
        <button className="explore-btn-big" style={{ marginTop: 16 }} onClick={() => go('profile')}>Back to Profile</button>
      </div>
    </Phone>
  )
}

/* ───────── APP / PROTOTYPE NAV ───────── */
const NAV = [
  ['splash', '🎧 Splash'], ['about', 'About'], ['welcome', 'Welcome'], ['signup', 'Sign Up'], ['login', 'Login'], ['otp', 'OTP'], ['forgot', 'Forgot'], ['location-prime', '📍 Location'], '|',
  ['home', 'Home'], ['explore', '🔍 Explore'], ['walk-detail', 'Walk Detail'], ['bookings', '🎟 Bookings'], ['passport', '📖 Passport'],
  ['neighbourhood', '🗺 Neighbourhood'], ['notifications', '🔔 Notifications'], '|',
  ['walk', 'Active Walk'], ['complete', 'Complete'], ['profile', 'Profile'], ['settings', 'Settings'],
]

const USER_PAGES = ['bookings', 'passport', 'notifications', 'profile', 'settings', 'walk', 'complete']

export default function App() {
  const [page, setPage] = useState('splash')
  const [walk, setWalk] = useState(() => betaWalks(walks, LIVE)[0])
  const [walkReturn, setWalkReturn] = useState('explore')
  const [nb, setNb] = useState(() => betaNeighbourhoods(neighbourhoods, walks, LIVE)[0])
  const [earned, setEarned] = useState(false)
  const [boot, setBoot] = useState(LIVE ? 'loading' : 'ready')   // loading | ready | error
  const [notice, setNotice] = useState('')
  const [consentNext, setConsentNext] = useState('home')
  const resumeBuy = useRef(null)
  const loadAll = async () => {
    setBoot('loading')
    try {
      await hydrateCatalog()
      setWalk(betaWalks(walks, LIVE)[0]); setNb(betaNeighbourhoods(neighbourhoods, walks, LIVE)[0])
      if (api.isSignedIn()) { await hydrateUser().catch(() => {}); setConsentNext('home'); syncPending().catch(() => {}) }
      setBoot('ready')
    } catch (e) { setBoot('error') }
  }
  useEffect(() => { if (LIVE) loadAll() }, [])
  // walks finished or played with no signal are sent as soon as the phone is back online
  useEffect(() => { if (!LIVE) return; const f = () => { if (api.isSignedIn()) syncPending().then(s => s && hydrateUser().catch(() => {})).catch(() => {}) }; window.addEventListener('online', f); return () => window.removeEventListener('online', f) }, [])
  useEffect(() => onSessionEnded(reason => {
    clearUserData()
    setNotice(reason === 'other_device' ? 'You were signed out because this account was signed in on another device.' : 'Your session has ended. Please sign in again.')
    setPage('login')
  }), [])
  const onAuthed = async () => { setNotice(''); await hydrateUser().catch(() => {}); syncPending().catch(() => {}) }
  // on every screen change: set the page title and move focus to the new screen (for keyboard / screen-reader users)
  useEffect(() => {
    const label = (NAV.find(n => n[0] === page) || [page, page])[1].replace(/^[^A-Za-z]+/, '')
    document.title = `${label} · NoB`
    const el = document.querySelector('.stage .screen')
    if (el) { el.setAttribute('tabindex', '-1'); el.setAttribute('role', 'main'); el.setAttribute('aria-label', label); el.focus({ preventScroll: true }) }
  }, [page])
  const go = async p => {
    if ((p === 'walk' || p === 'complete') && walk?.previewOnly) { setPage('walk-detail'); return }
    if (LIVE) {
      const signedIn = api.isSignedIn()
      if (USER_PAGES.includes(p) && !signedIn) { setNotice('Please sign in to continue.'); setPage('login'); return }
      if (signedIn && (USER_PAGES.includes(p) || p === 'home')) { try { await hydrateUser() } catch (_) {} }
      // accept the current Terms and Privacy Policy first (new Google / emailed-code accounts, or after they change)
      if (signedIn && profile.user && profile.user.consent_required && (USER_PAGES.includes(p) || p === 'home')) { setConsentNext(p); setPage('consent'); return }
      if (p === 'home' && resumeBuy.current) {
        const target = resumeBuy.current
        resumeBuy.current = null
        if (signedIn && walk?.id === target) { setPage('walk-detail'); return }
      }
      if (p === 'splash') resumeBuy.current = null
    }
    if (p !== 'passport') setEarned(false)
    setPage(p)
  }
  const signInForWalk = () => { resumeBuy.current = walk?.id; setNotice('Sign in or create an account to get this walk.'); setPage('login') }
  const openWalk = w => { resumeBuy.current = null; setWalkReturn(['home', 'neighbourhood', 'explore'].includes(page) ? page : 'explore'); setWalk(w); setPage('walk-detail') }
  const openNb = n => { setNb(n); setPage('neighbourhood') }
  const startWalk = w => { if (!w || w.previewOnly) return; setWalk(w); setPage('walk') }
  const toPassport = e => {
    setEarned(e ? walk?.neighbourhood || false : false)
    // Refresh the passport on a real award (including one that was confirmed after an offline sync).
    if (e && LIVE) return go('passport')
    setPage('passport')
  }

  const screens = {
    splash: <Splash ready={boot === 'ready'} onContinue={replay => setPage(afterSplash({
      live: LIVE, signedIn: LIVE && api.isSignedIn(), consentRequired: !!profile.user?.consent_required, replay,
    }))} />,
    about: <About go={go} />,
    welcome: <Welcome go={go} onAuthed={onAuthed} />,
    signup: <Signup go={go} onAuthed={onAuthed} />,
    login: <Login go={go} onAuthed={onAuthed} notice={notice} />,
    otp: <OtpLogin go={go} onAuthed={onAuthed} />,
    forgot: <ForgotPassword go={go} setNotice={setNotice} />,
    consent: <Consent go={go} next={consentNext} />,
    'location-prime': <LocationPrime go={go} />,
    home: <Home go={go} openNb={openNb} openWalk={openWalk} />,
    explore: <Explore go={go} openWalk={openWalk} />,
    'walk-detail': <WalkDetailLoader key={walk?.id} walk={walk} onReady={setWalk} onBack={() => go(walkReturn)} onStart={() => startWalk(walk)} onSignIn={signInForWalk} onBookings={() => go('bookings')} onPassport={() => go('passport')} />,
    bookings: <Bookings go={go} startWalk={startWalk} />,
    passport: <Passport go={go} earned={earned} />,
    neighbourhood: <Neighbourhood key={nb?.slug} nb={nb} go={go} openWalk={openWalk} />,
    notifications: <Notifications go={go} />,
    walk: walk?.testWalk ? <RehearsalWalk key={walk.id} walk={walk} go={go}/> : <Walk key={walk?.id} walk={walk} go={go} />,
    'preview-complete': <RehearsalComplete go={go}/>,
    complete: <Complete walk={walk} go={go} toPassport={toPassport} />,
    profile: <Profile go={go} toPassport={toPassport} />,
    settings: <Settings go={go} />,
  }

  if (boot === 'error' || (boot !== 'ready' && page !== 'splash')) {
    return (
      <div className="stage"><div className="phone-col"><div className="phone"><div className="screen" style={{ display: 'grid', placeItems: 'center', textAlign: 'center', padding: 24 }}>
        {boot === 'loading'
          ? <div role="status">Loading walks…</div>
          : <div className="empty-state"><div className="empty-title">Can't reach the server</div><div className="empty-body">Check your connection and try again.</div><button className="btn-ghost empty-cta" style={{ width: 'auto', padding: '9px 18px', fontSize: 13 }} onClick={loadAll}>Try again</button></div>}
      </div></div></div></div>
    )
  }

  return (
    <>
      {!LIVE && <nav className="nav-row" aria-label="Prototype screens">
        {NAV.map((n, i) => n === '|'
          ? <div className="nav-sep" key={i} />
          : <button key={n[0]} className={cx('navbtn', page === n[0] && 'active')} aria-current={page === n[0] ? 'page' : undefined} onClick={() => go(n[0])}>{n[1]}</button>)}
      </nav>}
      <div className="stage" key={page}>{screens[page]}</div>
    </>
  )
}
