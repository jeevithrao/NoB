import { API_BASE } from './config.js'
import { createAdminApi } from './api.js'
import { draftFields, validateDraft } from './editor.js'

const root = document.querySelector('#app')
const state = { user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, editor: null, loading: false, error: '', notice: '' }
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
  Object.assign(state, { user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, editor: null, loading: false, error: '' })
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
  if (authBusy || !leaveEditor()) return
  authBusy = true; reset(); state.notice = ''; render()
  try { await api.logout() } catch { state.notice = 'Signed out on this page. Server logout could not be confirmed.' }
  finally { authBusy = false; render(); focusLogin() }
}
async function loadSection(section = state.section, offset = state.offset) {
  if (!leaveEditor()) return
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
  if (!leaveEditor()) return
  const v = ++detailVersion, currentView = viewVersion
  state.selected = { loading: true, id }; render(); root.querySelector('#detail-heading')?.focus()
  try {
    const detail = await api.tour(id)
    if (v === detailVersion && currentView === viewVersion && state.user) state.selected = detail
  } catch (e) { if (v === detailVersion && currentView === viewVersion && state.user) state.selected = { id, error: e.message } }
  finally { if (v === detailVersion && currentView === viewVersion && state.user) { render(); root.querySelector('#detail-heading')?.focus() } }
}
function closeDetail() { const id = state.selected?.id; detailVersion++; state.selected = null; render(); [...root.querySelectorAll('[data-tour]')].find(n => n.dataset.tour === id)?.focus() }
// All draft mutations are explicit. A lost response is never automatically retried.
function leaveEditor() {
  const e = state.editor
  if (!e) return true
  if (e.busy) return false
  if (e.dirty && !window.confirm('Discard unsaved draft changes?')) return false
  state.editor = null
  return true
}
window.addEventListener('beforeunload', event => {
  if (state.editor?.dirty || state.editor?.busy) { event.preventDefault(); event.returnValue = '' }
})
async function loadHoods(editor) {
  const city = editor.form.city.trim()
  const seq = ++editor.hoodSeq
  editor.hoodBusy = true; editor.hoodError = ''; render()
  try {
    const rows = await api.neighbourhoods(city)
    if (state.editor !== editor || seq !== editor.hoodSeq) return
    editor.hoods = rows; editor.hoodCity = city
    if (editor.form.neighbourhood_id && !rows.some(h => h.id === editor.form.neighbourhood_id)) {
      // Preserve the previous association until the user explicitly selects a replacement.
      editor.hoodError = 'The existing neighbourhood is not in this city. Select a valid area or choose None.'
    }
  } catch (error) {
    if (state.editor === editor && seq === editor.hoodSeq) editor.hoodError = error.message
  } finally {
    if (state.editor === editor && seq === editor.hoodSeq) { editor.hoodBusy = false; render() }
  }
}
function openEditor(tour = null) {
  if (!state.user || state.loading || state.editor || (tour && (tour.is_published !== false || tour.draft_editable !== true))) return
  const e = { id: tour?.id ?? null, version: tour?.content_version ?? null, form: draftFields(tour || {}), dirty: false, busy: false, error: '', hoods: [], hoodCity: null, hoodSeq: 0, hoodBusy: false, hoodError: '', uncertain: false }
  state.editor = e; render(); loadHoods(e); root.querySelector('#editor-heading')?.focus()
}
function closeEditor() {
  if (!leaveEditor()) return
  render(); (root.querySelector('#detail-heading') || root.querySelector('#new-draft'))?.focus()
}
async function saveEditor(e) {
  if (state.editor !== e || e.busy || e.uncertain || e.hoodBusy) return
  try {
    const body = validateDraft(e.form)
    if (body.neighbourhood_id && (e.hoodCity !== body.city || !e.hoods.some(h => h.id === body.neighbourhood_id))) throw Error('Load neighbourhoods for this city and select a valid area, or choose None.')
    e.error = ''; e.busy = true; render()
    const saved = e.id ? await api.updateDraft(e.id, e.version, body) : await api.createDraft(body)
    if (state.editor !== e || !state.user) return
    e.dirty = false; state.editor = null; state.query = ''; state.status = 'all'
    await loadSection('walks', 0)
    if (state.user && state.section === 'walks') await openTour(saved.id)
  } catch (error) {
    if (state.editor !== e) return
    // A timeout/network failure or an unexpected response may have committed server-side.
    // Require returning to the list instead of risking a duplicate create or lost update.
    if (e.busy && (error.status === 409 || error.status === 0 || error.status >= 500 || error.status === undefined)) {
      e.uncertain = true
      e.error = error.message + ' Return to the walk list and check the latest server state before retrying.'
    } else e.error = error.message
  } finally {
    if (state.editor === e) { e.busy = false; render(); if (e.error) root.querySelector('#editor-error')?.focus() }
  }
}
function renderEditor(e) {
  const update = (key, value) => { e.form[key] = value; e.dirty = true }
  const input = (key, label, attrs = {}) => el('div', { class: 'edit-field' }, el('label', { for: 'draft-'+key }, label), el('input', { id: 'draft-'+key, value: e.form[key], disabled: e.busy, ...attrs, on: { input: ev => update(key, ev.target.value) } }))
  const check = (key, label) => el('label', { class: 'edit-check' }, el('input', { type: 'checkbox', checked: e.form[key], disabled: e.busy, on: { change: ev => { update(key, ev.target.checked); if (key === 'is_free') render() } } }), label)
  const select = (key, label, opts, disabled = false) => el('div', { class:'edit-field' }, el('label',{for:'draft-'+key},label), el('select',{id:'draft-'+key,disabled:e.busy||disabled,on:{change:ev=>update(key,ev.target.value)}},opts.map(([v,l])=>el('option',{value:v,selected:e.form[key]===v},l))))
  const hoods = [['','None'], ...e.hoods.map(h => [h.id, h.name])]
  if (e.form.neighbourhood_id && !hoods.some(([id])=>id===e.form.neighbourhood_id)) hoods.push([e.form.neighbourhood_id,'Current assignment (verify city)'])
  const form = el('form', { class:'draft-form', on:{submit: ev=>{ev.preventDefault();saveEditor(e)}} },
    el('div',{class:'edit-grid'},input('name','Walk name',{required:true,maxlength:255}),input('city','City',{required:true,maxlength:100}),
      select('neighbourhood_id','Neighbourhood',hoods,e.hoodBusy),button(e.hoodBusy?'Loading areas…':'Load neighbourhoods for city',()=>loadHoods(e),{class:'secondary',disabled:e.busy||e.hoodBusy}),
      input('duration_min','Duration (minutes)',{inputmode:'numeric',maxlength:4}),input('distance_km','Distance (km)',{inputmode:'decimal',maxlength:6}),
      input('theme','Theme',{maxlength:50}),select('difficulty','Difficulty',[['','Not specified'],['Easy','Easy'],['Moderate','Moderate'],['Hard','Hard']]),
      input('start_point','Starting point',{maxlength:255}),input('price','Price (₹)',{inputmode:'decimal',maxlength:11,disabled:e.busy||e.form.is_free,required:!e.form.is_free}),check('is_free','Free walk'),check('is_featured','Featured when published')),
    e.hoodError ? notice(e.hoodError,true) : null,
    el('div',{class:'edit-field'},el('label',{for:'draft-description'},'Description'),el('textarea',{id:'draft-description',rows:6,maxlength:10000,disabled:e.busy,on:{input:ev=>update('description',ev.target.value)}},e.form.description)),
    e.error ? el('p',{id:'editor-error',tabindex:'-1',role:'alert',class:'notice error'},e.error) : null,
    el('div',{class:'editor-actions'},el('button',{type:'submit',class:'primary',disabled:e.busy||e.uncertain||e.hoodBusy},e.busy?'Saving…':'Save draft'),button('Cancel',closeEditor,{class:'secondary',disabled:e.busy})))
  return el('section',{class:'panel editor-panel','aria-labelledby':'editor-heading'},el('div',{class:'panel-title'},el('h2',{id:'editor-heading',tabindex:'-1'},e.id?'Edit draft details':'New draft'),el('span',{class:'status draft'},e.id?`Draft · v${e.version}`:'Unpublished')),el('p',{class:'muted'},'Save details without publishing. Existing live, previously published or previously purchased walks cannot be edited in this checkpoint.'),form)
}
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
  panel.append(d.draft_editable === true && d.is_published === false ? button('Edit draft details', () => openEditor(d), { class: 'primary' }) : el('p', { class: 'fine' }, 'Read-only: live, previously published or previously purchased walks are protected.'), el('h3', {}, 'Stops'))
  panel.append(d.stops.length ? table(['Order', 'Stop', 'Audio', 'State'], d.stops.map(s => el('tr', {}, cell(s.order_index), cell(s.name), cell(s.audio_filename ? 'Attached' : 'Missing'), cell(s.archived_at ? 'Archived' : 'Active')))) : el('p', { class: 'empty' }, 'No stops yet.'))
  panel.append(el('h3', {}, 'Saved route'), el('p', { class: 'muted' }, Array.isArray(d.route?.coordinates) ? `${d.route.coordinates.length} recorded points` : 'No stored route.'))
  return panel
}
function renderDashboard() {
  const menu = [['walks', 'Walks'], ['purchases', 'Purchases'], ['audit', 'Audit log']]
  const name = menu.find(([k]) => k === state.section)?.[1] || 'Walks'
  const sidebar = el('aside', { class: 'sidebar' }, el('div', { class: 'brand' }, el('strong', {}, 'NoB.'), el('span', {}, 'ADMIN STUDIO')), el('nav', { 'aria-label': 'Admin navigation' }, menu.map(([k, label]) => button(label, () => { if (!leaveEditor()) return; state.status = 'all'; state.query = ''; loadSection(k, 0) }, { class: 'nav-button', disabled: state.editor?.busy, 'aria-current': state.section === k ? 'page' : null }))), el('div', { class: 'account' }, el('p', {}, state.user.full_name || state.user.email || 'Administrator'), button('Sign out', signOut, { class: 'secondary', disabled: state.editor?.busy })))
  const main = el('div', { class: 'workspace' }, el('header', { class: 'topline' }, el('div', {}, el('p', { class: 'eyebrow' }, 'Content operations'), el('h1', {}, name)), el('span', { class: 'tag' }, 'Draft studio')))
  if (state.editor) { main.append(renderEditor(state.editor)); return el('div', { class: 'dashboard' }, sidebar, main) }
  const results = el('div', { id: 'results' })
  const showWalkResults = () => { results.replaceChildren(walkTable()); root.querySelector('#result-count').textContent = `${filteredRows().length} of ${state.rows.length} on this page` }
  if (state.section === 'walks' && !state.loading && !state.error) {
    const input = el('input', { id: 'walk-search', type: 'search', placeholder: 'Search this page', value: state.query, 'aria-label': 'Search walks on this page', on: { input: e => { state.query = e.target.value; showWalkResults() } } })
    const filter = el('select', { id: 'walk-status', 'aria-label': 'Filter publication status', on: { change: e => { state.status = e.target.value; showWalkResults() } } }, [['all','All statuses'], ['live','Live'], ['draft','Draft']].map(([v,l]) => el('option', { value:v, selected: state.status === v }, l)))
    main.append(button('New draft', () => openEditor(), { id: 'new-draft', class: 'primary new-draft' }), el('div', { class: 'summary' }, el('div', {}, el('span', {}, 'Walks on page'), el('strong', {}, state.rows.length)), el('div', {}, el('span', {}, 'Live on page'), el('strong', {}, state.rows.filter(r => r.is_published).length)), el('div', {}, el('span', {}, 'Drafts on page'), el('strong', {}, state.rows.filter(r => !r.is_published).length))), el('div', { class: 'toolbar' }, input, filter, el('span', { id: 'result-count', role: 'status', class: 'muted' }, `${filteredRows().length} of ${state.rows.length} on this page`)))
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
