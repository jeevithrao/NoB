import { API_BASE } from './config.js'
import { createAdminApi } from './api.js'

const root = document.querySelector('#app')
const state = { user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, loading: false, error: '', notice: '' }
const PAGE_SIZE = 25
let viewVersion = 0, detailVersion = 0, authBusy = false
const api = createAdminApi({ base: API_BASE, onExpired: message => { reset(); state.notice = message; render(); focusLogin() } })
const formatMoney = p => Number.isSafeInteger(p) ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format(p / 100) : '—'
const formatDate = d => { const date = new Date(d ?? NaN); return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) }
// Every server-supplied value is inserted as a text node, never as HTML.
function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(attrs)) {
    if (key === 'class') node.className = value
    else if (key === 'on') for (const [event, fn] of Object.entries(value)) node.addEventListener(event, fn)
    else if (value === true) node.setAttribute(key, '')
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(key, String(value))
  }
  for (const child of children.flat(Infinity)) if (child !== null && child !== undefined) node.append(child instanceof Node ? child : document.createTextNode(String(child)))
  return node
}
const button = (label, fn, attrs = {}) => el('button', { type: 'button', ...attrs, on: { click: fn } }, label)
function reset() {
  viewVersion++; detailVersion++
  Object.assign(state, { user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, loading: false, error: '' })
}
function focusLogin() { root.querySelector('#email')?.focus() }
function notice(text, error = false) { return text ? el('p', { class: error ? 'notice error' : 'notice', role: error ? 'alert' : 'status' }, text) : null }
function renderLogin() {
  const email = el('input', { id: 'email', name: 'email', type: 'email', required: true, autocomplete: 'username', maxlength: '254', disabled: authBusy })
  const password = el('input', { id: 'password', name: 'password', type: 'password', required: true, autocomplete: 'current-password', disabled: authBusy })
  const submit = el('button', { type: 'submit', class: 'primary', disabled: authBusy }, authBusy ? 'Please wait…' : 'Sign in')
  const form = el('form', { on: { submit: async e => {
    e.preventDefault(); if (authBusy) return
    authBusy = true; state.notice = ''; submit.disabled = true; submit.textContent = 'Signing in…'
    root.querySelector('[role="alert"]')?.remove()
    const secret = password.value; password.value = ''; email.disabled = true; password.disabled = true
    try { state.user = await api.login(email.value, secret); state.notice = ''; await loadSection() }
    catch (error) { reset(); state.notice = error.message; }
    finally { authBusy = false; render(); if (!state.user) focusLogin() }
  } } }, el('label', { for: 'email' }, 'Admin email'), email, el('label', { for: 'password' }, 'Password'), password, submit)
  return el('section', { class: 'login-shell' }, el('div', { class: 'login-card' }, el('p', { class: 'eyebrow' }, 'NoB / Administration'), el('h1', {}, 'Welcome to the studio.'), el('p', { class: 'muted' }, 'Manage the stories, stops and routes behind every walk.'), notice(state.notice, true), form, el('p', { class: 'fine' }, 'Dedicated administrator accounts only. Refreshing the page signs you out of this interface.')))
}
async function signOut() {
  if (authBusy) return
  authBusy = true; reset(); state.notice = ''; render()
  try { await api.logout() } catch { state.notice = 'Signed out on this page. Server logout could not be confirmed.' }
  finally { authBusy = false; render(); focusLogin() }
}
async function loadSection(section = state.section, offset = state.offset) {
  const v = ++viewVersion; detailVersion++
  Object.assign(state, { section, offset, loading: true, error: '', rows: [], selected: null }); render()
  try {
    const rows = await api[section === 'walks' ? 'tours' : section](PAGE_SIZE, offset)
    if (v !== viewVersion || !state.user) return
    state.rows = rows
  } catch (e) { if (v === viewVersion && state.user) state.error = e.message }
  finally { if (v === viewVersion && state.user) { state.loading = false; render() } }
}
async function openTour(id) {
  const v = ++detailVersion, currentView = viewVersion
  state.selected = { loading: true, id }; render(); root.querySelector('#detail-heading')?.focus()
  try {
    const detail = await api.tour(id)
    if (v === detailVersion && currentView === viewVersion && state.user) state.selected = detail
  } catch (e) { if (v === detailVersion && currentView === viewVersion && state.user) state.selected = { id, error: e.message } }
  finally { if (v === detailVersion && currentView === viewVersion && state.user) { render(); root.querySelector('#detail-heading')?.focus() } }
}
function closeDetail() { const id = state.selected?.id; detailVersion++; state.selected = null; render(); [...root.querySelectorAll('[data-tour]')].find(n => n.dataset.tour === id)?.focus() }
const cell = value => el('td', {}, value ?? '—')
function table(headers, rows) {
  return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Results table' }, el('table', {}, el('thead', {}, el('tr', {}, headers.map(h => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows)))
}
function filteredRows() {
  const q = state.query.trim().toLowerCase()
  return state.rows.filter(r => (state.status === 'all' || (state.status === 'live' ? r.is_published === true : r.is_published === false)) && (!q || String(r.name ?? '').toLowerCase().includes(q) || String(r.city ?? '').toLowerCase().includes(q)))
}
function walkTable() {
  const rows = filteredRows()
  return rows.length ? table(['Walk', 'Status', 'Stops', 'Version', 'Price'], rows.map(r => el('tr', {}, cell(button(r.name ?? 'Untitled', () => openTour(r.id), { class: 'text-button', 'data-tour': r.id })), cell(el('span', { class: `status ${r.is_published ? 'live' : 'draft'}` }, r.is_published ? 'Live' : 'Draft')), cell(r.stop_count), cell(r.content_version), cell(formatMoney(r.price_paise))))) : el('p', { class: 'empty' }, 'No walks match this page. Change filters or go to another page.')
}
function renderDetail() {
  const d = state.selected
  if (!d) return null
  const panel = el('section', { class: 'panel detail', 'aria-labelledby': 'detail-heading' }, el('div', { class: 'panel-title' }, el('h2', { id: 'detail-heading', tabindex: '-1' }, d.name ?? 'Walk details'), button('Close details', closeDetail, { class: 'secondary' })))
  if (d.loading) { panel.append(notice('Loading walk details…')); return panel }
  if (d.error) { panel.append(notice(d.error, true), button('Retry', () => openTour(d.id), { class: 'secondary' })); return panel }
  panel.append(el('p', { class: 'muted' }, `${d.city ?? '—'} · Version ${d.content_version ?? '—'} · ${d.is_published ? 'Live' : 'Draft'}`), el('p', { class: 'description' }, d.description || 'No description yet.'), el('h3', {}, 'Publishing checklist'))
  panel.append(d.problems.length ? el('ul', { class: 'blockers' }, d.problems.map(p => el('li', {}, p))) : notice('No publishing blockers reported by the server.'))
  panel.append(el('p', { class: 'fine' }, 'Read-only preview. Editing and publishing are not enabled in this checkpoint.'), el('h3', {}, 'Stops'))
  panel.append(d.stops.length ? table(['Order', 'Stop', 'Audio', 'State'], d.stops.map(s => el('tr', {}, cell(s.order_index), cell(s.name), cell(s.audio_filename ? 'Attached' : 'Missing'), cell(s.archived_at ? 'Archived' : 'Active')))) : el('p', { class: 'empty' }, 'No stops yet.'))
  panel.append(el('h3', {}, 'Saved route'), el('p', { class: 'muted' }, Array.isArray(d.route?.coordinates) ? `${d.route.coordinates.length} recorded points` : 'No stored route.'))
  return panel
}
function renderDashboard() {
  const menu = [['walks', 'Walks'], ['purchases', 'Purchases'], ['audit', 'Audit log']]
  const name = menu.find(([k]) => k === state.section)?.[1] || 'Walks'
  const sidebar = el('aside', { class: 'sidebar' }, el('div', { class: 'brand' }, el('strong', {}, 'NoB.'), el('span', {}, 'ADMIN STUDIO')), el('nav', { 'aria-label': 'Admin navigation' }, menu.map(([k, label]) => button(label, () => { state.status = 'all'; state.query = ''; loadSection(k, 0) }, { class: 'nav-button', 'aria-current': state.section === k ? 'page' : null }))), el('div', { class: 'account' }, el('p', {}, state.user.full_name || state.user.email || 'Administrator'), button('Sign out', signOut, { class: 'secondary' })))
  const main = el('div', { class: 'workspace' }, el('header', { class: 'topline' }, el('div', {}, el('p', { class: 'eyebrow' }, 'Content operations'), el('h1', {}, name)), el('span', { class: 'tag' }, 'Read-only preview')))
  const results = el('div', { id: 'results' })
  const showWalkResults = () => { results.replaceChildren(walkTable()); root.querySelector('#result-count').textContent = `${filteredRows().length} of ${state.rows.length} on this page` }
  if (state.section === 'walks' && !state.loading && !state.error) {
    const input = el('input', { id: 'walk-search', type: 'search', placeholder: 'Search this page', value: state.query, 'aria-label': 'Search walks on this page', on: { input: e => { state.query = e.target.value; showWalkResults() } } })
    const filter = el('select', { id: 'walk-status', 'aria-label': 'Filter publication status', on: { change: e => { state.status = e.target.value; showWalkResults() } } }, [['all','All statuses'], ['live','Live'], ['draft','Draft']].map(([v,l]) => el('option', { value:v, selected: state.status === v }, l)))
    main.append(el('div', { class: 'summary' }, el('div', {}, el('span', {}, 'Walks on page'), el('strong', {}, state.rows.length)), el('div', {}, el('span', {}, 'Live on page'), el('strong', {}, state.rows.filter(r => r.is_published).length)), el('div', {}, el('span', {}, 'Drafts on page'), el('strong', {}, state.rows.filter(r => !r.is_published).length))), el('div', { class: 'toolbar' }, input, filter, el('span', { id: 'result-count', role: 'status', class: 'muted' }, `${filteredRows().length} of ${state.rows.length} on this page`)))
  }
  if (state.loading) results.append(notice('Loading…'))
  else if (state.error) results.append(notice(state.error, true), button('Retry', () => loadSection(), { class: 'secondary' }))
  else if (state.section === 'walks') results.append(walkTable())
  else if (!state.rows.length) results.append(el('p', { class: 'empty' }, 'No records on this page.'))
  else if (state.section === 'purchases') results.append(table(['Booking', 'Status', 'Amount', 'Locked', 'Created'], state.rows.map(r => el('tr', {}, cell(r.booking_ref), cell(r.status), cell(formatMoney(r.amount_paise)), cell(r.is_locked ? 'Yes' : 'No'), cell(formatDate(r.created_at))))))
  else results.append(table(['Action', 'Entity', 'Entity ID', 'Created'], state.rows.map(r => el('tr', {}, cell(r.action), cell(r.entity_type), cell(r.entity_id), cell(formatDate(r.created_at))))))
  const pagination = el('div', { class: 'pager' }, button('Previous page', () => loadSection(state.section, Math.max(0,state.offset-PAGE_SIZE)), { class:'secondary', disabled: state.loading || state.offset === 0 }), el('span', {}, `Page ${Math.floor(state.offset/PAGE_SIZE)+1}`), button('Next page', () => loadSection(state.section, state.offset+PAGE_SIZE), { class:'secondary', disabled: state.loading || Boolean(state.error) || state.rows.length < PAGE_SIZE }))
  main.append(el('section', { class: 'panel', 'aria-label': `${name} list` }, results, pagination))
  const detail = renderDetail(); if (detail) main.append(detail)
  return el('div', { class: 'dashboard' }, sidebar, main)
}
function render() { root.replaceChildren(state.user ? renderDashboard() : renderLogin()) }
render()
