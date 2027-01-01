import { API_BASE, ADMIN_PEDESTRIAN_ROUTER_URL } from './config.js'
import { createAdminApi } from './api.js?v=basavanagudi-setup-v6'
import { draftFields, validateDraft, stopFields, validateStop, activeOrder, moveStop, routePoint, validateRoute, routeLength, parseGpx, routeBounds, walkRouteRows, newWalkRow, validateWalkRows, walkRowMatches, routeMapPoints, mapViewport, parseCheckpointList, parseRoutePointList, parseGpxWaypoints, applyCheckpoint, parseGoogleMapsLocation, applyWalkLocation, validateNarration, NARRATION_ACCEPT, legKey, newRouteCheckpoint, splitCheckpointLegs, checkpointPath, orphanCheckpointCount, parseLegCheckpointList, isBasavanagudiPreset, buildBasavanagudiSetup, basavanagudiCodeForRow, basavanagudiSetupMatches, suggestBasavanagudiAudio, publicationBlockers, QUEST_KINDS, questForm, validateQuestDraft } from './editor.js?v=publication-review-v1'

const root = document.querySelector('#app')
const state = { includeArchived:false, actionBusy:false, user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, editor: null, loading: false, error: '', notice: '' }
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
  disposeStopEditor(state.editor)
  viewVersion++; detailVersion++
  Object.assign(state, { includeArchived:false, actionBusy:false, user: null, section: 'walks', status: 'all', query: '', offset: 0, rows: [], selected: null, editor: null, loading: false, error: '' })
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
  return el('section', { class: 'login-shell' }, el('div', { class: 'login-card' }, el('img',{class:'login-logo',src:'./assets/footnotes-wordmark.png',alt:'Footnotes of Bangalore'}), el('h1', {}, 'Welcome to the studio.'), el('p', { class: 'muted' }, 'Manage the stories, stops and routes behind every walk.'), notice(state.notice, true), form, el('p', { class: 'fine' }, 'Dedicated administrator accounts only. Refreshing the page signs you out of this interface.')))
}
async function signOut() {
  if (authBusy || state.actionBusy || !leaveEditor()) return
  authBusy = true; reset(); state.notice = ''; render()
  try { await api.logout() } catch { state.notice = 'Signed out on this page. Server logout could not be confirmed.' }
  finally { authBusy = false; render(); focusLogin() }
}
async function loadSection(section = state.section, offset = state.offset) {
  if (state.actionBusy || !leaveEditor()) return
  const v = ++viewVersion; detailVersion++
  Object.assign(state, { section, offset, loading: true, error: '', rows: [], selected: null }); render()
  try {
    const rows = await api[section === 'walks' ? 'tours' : section](PAGE_SIZE, offset, state.includeArchived)
    if (v !== viewVersion || !state.user) return
    state.rows = rows
  } catch (e) { if (v === viewVersion && state.user) state.error = e.message }
  finally { if (v === viewVersion && state.user) { state.loading = false; render() } }
}
async function openTour(id) {
  if (state.actionBusy || !leaveEditor()) return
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
  disposeStopEditor(e)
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
  if (!state.user || state.loading || state.actionBusy || state.editor || (tour && (tour.is_published !== false || tour.draft_editable !== true))) return
  const e = { id: tour?.id ?? null, version: tour?.content_version ?? null, form: draftFields(tour || {}), dirty: false, busy: false, error: '', hoods: [], hoodCity: null, hoodSeq: 0, hoodBusy: false, hoodError: '', uncertain: false, extraOpen:false }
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
    if(/city|neighbourhood/i.test(error.message))e.extraOpen=true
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
    el('div',{class:'edit-grid'},input('name','Walk name',{required:true,maxlength:255}),
      el('div',{class:'edit-field'},el('label',{for:'draft-status'},'Status'),el('select',{id:'draft-status',disabled:e.busy,on:{change:ev=>update('coming_soon',ev.target.value==='soon')}},el('option',{value:'draft',selected:!e.form.coming_soon},'Draft'),el('option',{value:'soon',selected:e.form.coming_soon},'Coming soon')))),
    el('div',{class:'edit-field'},el('label',{for:'draft-description'},'Description'),el('textarea',{id:'draft-description',rows:5,maxlength:10000,disabled:e.busy,on:{input:ev=>update('description',ev.target.value)}},e.form.description)),
    el('div',{class:'edit-grid'},input('price','Price (₹)',{inputmode:'decimal',maxlength:11,disabled:e.busy||e.form.is_free,required:!e.form.is_free}),check('is_free','Free walk'),
      input('duration_min','Duration (minutes)',{inputmode:'numeric',maxlength:4}),input('distance_km','Distance (km)',{inputmode:'decimal',maxlength:6}),input('start_point','Starting point',{maxlength:255})),
    el('div',{class:'edit-field'},el('label',{for:'draft-windows'},'Recommended walking windows (one per line)'),el('textarea',{id:'draft-windows',rows:3,maxlength:324,disabled:e.busy,on:{input:ev=>update('windowsText',ev.target.value)}},e.form.windowsText)),
    el('details',{class:'walk-extra',open:e.extraOpen,on:{toggle:ev=>{e.extraOpen=ev.target.open}}},el('summary',{},'Location and additional details'),
      el('div',{class:'edit-grid'},input('city','City',{required:true,maxlength:100}),select('neighbourhood_id','Neighbourhood',hoods,e.hoodBusy),
        button(e.hoodBusy?'Loading areas…':'Load neighbourhoods for city',()=>loadHoods(e),{class:'secondary',disabled:e.busy||e.hoodBusy}),
        input('theme','Theme',{maxlength:50}),select('difficulty','Difficulty',[['','Not specified'],['Easy','Easy'],['Moderate','Moderate'],['Hard','Hard']]),
        input('languagesText','Languages (comma separated)',{maxlength:500}),check('is_featured','Featured in discovery')),
      el('div',{class:'edit-field'},el('label',{for:'draft-timing_note'},'Timing note / venue access'),el('textarea',{id:'draft-timing_note',rows:3,maxlength:500,disabled:e.busy,on:{input:ev=>update('timing_note',ev.target.value)}},e.form.timing_note))),
    e.hoodError ? notice(e.hoodError,true) : null,
    e.error ? el('p',{id:'editor-error',tabindex:'-1',role:'alert',class:'notice error'},e.error) : null,
    el('div',{class:'editor-actions'},el('button',{type:'submit',class:'primary',disabled:e.busy||e.uncertain||e.hoodBusy},e.busy?'Saving…':'Save changes'),button('Cancel',closeEditor,{class:'secondary',disabled:e.busy})))
  return el('section',{class:'panel editor-panel','aria-labelledby':'editor-heading'},el('div',{class:'panel-title'},el('h2',{id:'editor-heading',tabindex:'-1'},e.id?'Walk details':'Add walk'),el('span',{class:'status draft'},e.id?`Draft · v${e.version}`:'Unpublished')),el('p',{class:'muted'},'A coming-soon walk is visible but not bookable. Publish from Preview when ready.'),form,e.id?el('div',{class:'details-photos'},el('h3',{},'Walk photos'),button('Manage photos',()=>{const tour=state.selected;if(tour?.id===e.id&&leaveEditor())openPhotoEditor(tour)},{class:'secondary',disabled:e.busy||e.uncertain})):null)
}
function disposeStopEditor(e) {
  if(e?.photoUrl){URL.revokeObjectURL(e.photoUrl); e.photoUrl=null}
  if ((e?.kind === 'walk-route' || e?.kind === 'preview') && e.audioUrl) { URL.revokeObjectURL(e.audioUrl); e.audioUrl = null }
}
// Walk Route: one table for stop order, coordinates and narration.
function openWalkRoute(tour) {
  if(!state.user||state.editor||state.actionBusy||!Array.isArray(tour.stops))return
  let points=[],error=''
  try{if(tour.route)points=validateRoute(tour.route.coordinates).coordinates}catch{error='The saved route is invalid. Import a new route.'}
  const rows=walkRouteRows(tour),legs=splitCheckpointLegs(rows,points)
  state.editor={kind:'walk-route',tour,rows,nextKey:0,points,legMode:legs!==null,legs:legs||new Map(),legTexts:new Map(),routeDirty:false,street:false,mapView:null,mapMode:'browse',bulkText:'',routeText:'',dirty:false,busy:false,uncertain:false,error,message:'',audioUrl:null,audioKey:null,batch:[],dragKey:null}
  // Opening a genuinely empty, editable Basavanagudi draft preloads the template
  // locally. Other walks and existing/archived content are never auto-replaced.
  const e=state.editor
  if(isBasavanagudiPreset(tour)&&routeEditable(e)&&tour.stops.length===0&&!tour.route){
    stageBasavanagudi(e,buildBasavanagudiSetup(tour))
  }
  render();root.querySelector('#walk-route-heading')?.focus()
}
function routeEditable(e){return e.tour.draft_editable===true&&!e.tour.is_published&&!e.tour.archived_at}
function routeBlocked(e){return e.busy||e.uncertain||!routeEditable(e)}
function stageBasavanagudi(e,plan){
  disposeStopEditor(e)
  e.rows=plan.rows;e.points=plan.points;e.legs=plan.legs;e.legMode=true;e.legTexts=new Map()
  e.routeDirty=true;e.mapMode='browse';e.mapView=null;e.bulkText='';e.routeText='';e.batch=[]
  routeTouched(e,true)
  e.message='Basavanagudi route prepared: 21 audio stops and 12 navigation checkpoints. Add the recordings, review the map, and save.'
}
async function loadBasavanagudi(e){
  if(state.editor!==e||routeBlocked(e)||!isBasavanagudiPreset(e.tour))return
  const plan=buildBasavanagudiSetup(e.tour)
  if(e.dirty&&!window.confirm('Discard unsaved edits and selected files before loading the prepared route?'))return
  const unmatched=plan.unmatched
  if(unmatched.length){
    const summary=unmatched.slice(0,8).map(stop=>stop.name).join(', ')+(unmatched.length>8?' and others':'')
    if(!window.confirm('The preset can safely reuse '+plan.matched+' existing stop IDs. '+unmatched.length+' unmatched existing stops ('+summary+') would be archived only when you save. Their stored audio is retained; they will not be automatically assigned to new stops. Continue?'))return
    // Avoid starting an archive sequence that would be rejected because an
    // unmatched existing stop has authored quests. A stale version is still
    // rejected by every subsequent write.
    e.busy=true;e.error='';render()
    try{
      const quests=await api.getQuests(e.tour.id)
      if(state.editor!==e||!state.user)return
      if(quests.content_version!==e.tour.content_version)throw Error('This draft changed. Reopen it before loading the preset.')
      if(quests.quests.some(q=>unmatched.some(stop=>stop.id===q.stop_id)))throw Error('One or more unmatched stops have quests. Reassign those quests first, or retain the current route; no content was changed.')
    }catch(ex){if(state.editor===e){e.error=ex.message;e.busy=false;render()}return}
    e.busy=false
  }else if(e.tour.stops.length||e.tour.route){
    if(!window.confirm('Load the prepared 21-stop route? Matching existing stop IDs and their audio will be retained. Changes are saved only when you choose Save walk route.'))return
  }
  if(state.editor!==e||routeBlocked(e))return
  stageBasavanagudi(e,plan);render()
}
function renderBasavanagudiSetup(e,blocked){
  if(!isBasavanagudiPreset(e.tour))return null
  const ready=basavanagudiSetupMatches(e.rows,currentCandidate(e))
  const audioCount=e.rows.filter(row=>!row.removeAudio&&(row.file||routeOriginal(e,row)?.audio_filename)).length
  return el('section',{class:'basavanagudi-setup','aria-label':'Prepared Basavanagudi route'},
    el('div',{},el('h3',{},ready?'Basavanagudi route ready':'Prepared Basavanagudi route'),
      el('p',{class:'fine'},ready?'21 audio stops · 12 navigation checkpoints · '+audioCount+' audio files attached or selected.':'Load all 21 named stops and 12 checkpoints in the supplied walking order. Matching saved stop IDs and audio will be reused.')),
    ready?el('p',{class:'fine'},'Use the BS codes beside each stop. Select at most 20 audio files, assign and save; allow one minute before the final batch.'):button('Load Basavanagudi route',()=>loadBasavanagudi(e),{class:'primary',disabled:blocked}))
}
function routeTouched(e,keepStreet=false){if(!keepStreet)e.street=false;e.dirty=true;e.error='';e.message='';const save=root.querySelector('#save-walk-route');if(save&&!routeBlocked(e))save.disabled=false}
function routeClose(e){const id=e.tour.id;if(leaveEditor())openTour(id)}
function routeRow(e,key){return e.rows.find(r=>r.key===key)}
function routeOriginal(e,row){return e.tour.stops.find(s=>s.id===row.id)}
function protectCheckpointLegs(e,nextRows){
  if(!e.legMode)return true
  const lost=orphanCheckpointCount(nextRows,e.legs)
  const valid=new Set(nextRows.slice(1).map((row,i)=>legKey(nextRows[i],row)))
  if([...e.legTexts].some(([key,text])=>text.trim()&&!valid.has(key))){e.error='Add or clear the pasted checkpoint list before moving these stops.';render();return false}
  if(lost&&!window.confirm('This changes the order of stops and removes '+lost+' navigation checkpoints from the affected legs. Continue?'))return false
  if(lost){
    const keep=new Set(nextRows.slice(1).map((row,i)=>legKey(nextRows[i],row)))
    for(const key of e.legs.keys())if(!keep.has(key)){e.legs.delete(key);e.legTexts.delete(key)}
  }
  return true
}
// Switching to an imported or hand-drawn path is deliberate. Never overwrite
// an existing verified path with a shortest route merely on opening the editor.
function navigationCheckpointCount(e){return [...e.legs.values()].reduce((n,points)=>n+points.length,0)}
function currentCandidate(e){
  if(!e.legMode)return e.points
  if(!e.points.length&&!e.routeDirty&&!navigationCheckpointCount(e))return []
  try{return checkpointPath(e.rows,e.legs)}catch{return []}
}
function useManualPath(e,points){
  e.legMode=false;e.legs=new Map();e.legTexts=new Map();e.points=points;e.routeDirty=true
}
function enableLegMode(e){
  if(routeBlocked(e)||e.legMode)return
  const legs=splitCheckpointLegs(e.rows,e.points)
  if(!legs&&e.points.length&&!window.confirm('The saved path does not pass exactly through the stop pins. Replace it with an editable checkpoint path? The original is retained until you save.'))return
  e.legMode=true;e.legs=legs||new Map();e.mapMode='browse';e.routeDirty=true;routeTouched(e,true);render()
}
function setStopCount(e,value) {
  if(routeBlocked(e))return
  const n=Number(value)
  if(!/^\d{1,3}$/.test(String(value).trim())||!Number.isInteger(n)||n>200){e.error='Enter a stop count from 0 to 200.';render();return}
  if(n<e.rows.length&&!window.confirm('Remove the last '+(e.rows.length-n)+' stops? Saved stops will be archived when you save. Any unsaved files in those rows will be discarded.'))return
  if(n===e.rows.length)return
  if(!protectCheckpointLegs(e,e.rows.slice(0,n)))return
  disposeStopEditor(e)
  e.rows=e.rows.slice(0,n);e.batch=e.batch.map(b=>({...b,key:e.rows.some(r=>r.key===b.key)?b.key:''}))
  while(e.rows.length<n)e.rows.push(newWalkRow('new-'+ ++e.nextKey))
  routeTouched(e);render()
}
function moveRouteRow(e,from,to) {
  if(routeBlocked(e))return
  if(from===to||from<0||to<0||to>=e.rows.length)return
  const next=[...e.rows], [row]=next.splice(from,1);next.splice(to,0,row);if(!protectCheckpointLegs(e,next))return;e.rows=next;routeTouched(e);render()
}
function removeRouteRow(e,row) {
  if(routeBlocked(e)||!window.confirm('Remove '+(row.form.name||'this stop')+'? Saved stops will be archived when you save.'))return
  const next=e.rows.filter(r=>r!==row);if(!protectCheckpointLegs(e,next))return
  disposeStopEditor(e);e.rows=next;e.batch=e.batch.map(b=>({...b,key:b.key===row.key?'':b.key}));routeTouched(e);render()
}
function assignRouteFile(e,row,file) {
  if(routeBlocked(e)||!file)return
  try{validateNarration(file);disposeStopEditor(e);row.file=file;row.removeAudio=false;routeTouched(e)}
  catch(ex){e.error=ex.message}
  render()
}
function chooseBatch(e,files) {
  if(routeBlocked(e))return
  try{
    if(files.length>20)throw Error('Select at most 20 audio files at once.')
    files.forEach(validateNarration)
    e.batch=isBasavanagudiPreset(e.tour)?suggestBasavanagudiAudio(e.rows,files):files.map(file=>({file,key:''}));if(files.length)routeTouched(e)
  }catch(ex){e.error=ex.message}
  render()
}
function applyBatch(e) {
  if(routeBlocked(e))return
  const ids=e.batch.map(b=>b.key)
  if(ids.some(k=>!routeRow(e,k))||new Set(ids).size!==ids.length){e.error='Assign every file to a different stop.';render();return}
  if(ids.some(k=>routeRow(e,k).file)&&!window.confirm('Replace the currently selected files in these rows?'))return
  disposeStopEditor(e)
  for(const b of e.batch){const r=routeRow(e,b.key);r.file=b.file;r.removeAudio=false}
  e.batch=[];routeTouched(e);render()
}
async function previewRouteAudio(e,row){
  if(e.busy||e.uncertain||row.removeAudio)return
  disposeStopEditor(e);e.audioKey=null;e.error=''
  if(row.file){e.audioUrl=URL.createObjectURL(row.file);e.audioKey=row.key;render();return}
  if(!routeOriginal(e,row)?.audio_filename)return
  e.busy=true;render()
  try{const blob=await api.previewAudio(e.tour.id,row.id);if(state.editor===e&&state.user){e.audioUrl=URL.createObjectURL(blob);e.audioKey=row.key}}
  catch(ex){if(state.editor===e)e.error=ex.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
async function importWalkPath(e,file){
  if(routeBlocked(e)||!file)return
  if(!/\.gpx$/i.test(file.name)||file.size>5*1024*1024){e.error='Select a GPX file up to 5 MB.';render();return}
  e.busy=true;render()
  try{
    const points=parseGpx(await file.text())
    if(state.editor!==e)return
    if((currentCandidate(e).length||navigationCheckpointCount(e)||[...e.legTexts.values()].some(text=>text.trim()))&&!window.confirm('Replace the current path with this GPX file? Navigation checkpoints will be replaced by the verified track and unapplied entries discarded.'))return
    useManualPath(e,points);e.mapView=null;e.routeDirty=true;routeTouched(e);e.message='GPX loaded. Review the path, then save the walk route.'
  }catch(ex){if(state.editor===e)e.error=ex.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
const routerEndpoint = () => typeof ADMIN_PEDESTRIAN_ROUTER_URL==='string'?ADMIN_PEDESTRIAN_ROUTER_URL.trim():''
async function generateWalkPath(e) {
  if(routeBlocked(e)||!routerEndpoint()||e.legMode)return
  let points,url
  try{
    points=validateWalkRows(e.rows).map(b=>[b.lng,b.lat])
    if(points.length<2)throw Error('Enter at least two stops.')
    url=new URL(routerEndpoint())
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Configure an approved HTTPS pedestrian-routing endpoint.')
    url.pathname=url.pathname.replace(/\/$/,'')+'/'+points.map(p=>p.join(',')).join(';')
    url.search='overview=full&geometries=geojson&steps=false'
  }catch(ex){e.error=ex.message;render();return}
  if(!window.confirm('Send only these stop coordinates to the configured pedestrian routing provider? The returned route must be checked before saving.'))return
  e.busy=true;e.error='';render()
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),20000)
  try{
    const res=await fetch(url,{signal:controller.signal,credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'})
    if(!res.ok)throw Error('The route provider could not return a walking route.')
    const raw=await res.text();if(raw.length>2*1024*1024)throw Error('Route response is too large.')
    const data=JSON.parse(raw),route=data.routes?.[0]
    if(data.code!=='Ok'||!route||data.waypoints?.length!==points.length||route.legs?.length!==points.length-1)throw Error('The provider did not return a complete ordered route.')
    if(data.waypoints.some((w,i)=>!Array.isArray(w.location)||w.location.length!==2||!w.location.every(Number.isFinite)||routeLength([points[i],w.location])>.05))throw Error('One or more stops are too far from the walking path.')
    if(route.geometry?.type!=='LineString')throw Error('Invalid walking path.')
    const next=validateRoute(route.geometry.coordinates).coordinates
    if(state.editor!==e)return
    e.points=next;e.mapView=null;e.routeDirty=true;routeTouched(e);e.message='Candidate walking path generated. Check crossings, entrances and access before saving.'
  }catch(ex){if(state.editor===e)e.error=ex.message}
  finally{clearTimeout(timeout);if(state.editor===e){e.busy=false;render()}}
}
function appendCheckpoints(e,entries){
  if(routeBlocked(e))return
  if(e.rows.length+entries.length>200)throw Error('This walk can contain at most 200 audio stops.')
  const added=entries.map((entry,i)=>{
    const row=newWalkRow('new-'+(e.nextKey+i+1))
    return applyCheckpoint(row,[entry.lng,entry.lat],entry.name)
  })
  e.nextKey+=added.length;e.rows.push(...added);e.mapView=null;routeTouched(e,true)
  e.message=added.length+' audio stops added to the draft. Review names, order and pins before saving.'
}
function importCheckpointText(e){
  if(routeBlocked(e))return
  try{appendCheckpoints(e,parseCheckpointList(e.bulkText));e.bulkText=''}catch(ex){e.error=ex.message}
  render()
}
async function importCheckpointWaypoints(e,file){
  if(routeBlocked(e)||!file)return
  if(!/\.gpx$/i.test(file.name)||file.size>5*1024*1024){e.error='Select a GPX file up to 5 MB.';render();return}
  // Disable mutations while reading; append only after every waypoint is validated.
  e.busy=true;render()
  try{
    const entries=parseGpxWaypoints(await file.text())
    if(state.editor!==e)return
    e.busy=false;appendCheckpoints(e,entries)
  }catch(ex){if(state.editor===e)e.error=ex.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
function importRoutePoints(e){
  if(routeBlocked(e))return
  try{
    const points=parseRoutePointList(e.routeText)
    if((currentCandidate(e).length||navigationCheckpointCount(e)||[...e.legTexts.values()].some(text=>text.trim()))&&!window.confirm('Replace the current path with this ordered list? Audio stops remain unchanged; any unapplied checkpoint entries are discarded.'))return
    useManualPath(e,points);e.mapView=null;e.routeText='';e.routeDirty=true;routeTouched(e,true)
    e.message=points.length+' route points loaded. Review the actual walking path before saving.'
  }catch(ex){e.error=ex.message}
  render()
}
function placeCheckpoint(e,point){
  if(routeBlocked(e)||e.mapMode==='browse')return
  try{
    if(e.mapMode==='route-point'){
      if(e.points.length>=5000)throw Error('At most 5000 route points are supported.')
      const vertex=routePoint(...point)
      if(e.points.length&&JSON.stringify(e.points.at(-1))===JSON.stringify(vertex))throw Error('Choose a different route point.')
      e.points.push(vertex);e.routeDirty=true;routeTouched(e,true)
      e.message='Route point '+e.points.length+' placed. Click the next bend or checkpoint entrance in walking order.'
      render();return
    }
    if(e.mapMode==='append'){
      if(e.rows.length>=200)throw Error('This walk can contain at most 200 audio stops.')
      const row=applyCheckpoint(newWalkRow('new-'+(e.nextKey+1)),point,'Stop '+(e.rows.length+1))
      e.nextKey++;e.rows.push(row)
    }else{
      const row=routeRow(e,e.mapMode)
      if(!row)throw Error('Select an existing checkpoint.')
      applyCheckpoint(row,point,row.form.name||'Stop '+(e.rows.indexOf(row)+1))
      e.mapMode='browse'
    }
    routeTouched(e,true)
    e.message='Pin placed. Review the location before saving.'
  }catch(ex){e.error=ex.message}
  render()
}
function captureCheckpointLocation(e){
  if(routeBlocked(e)||e.mapMode==='browse')return
  if(!navigator.geolocation){e.error='Location capture is unavailable in this browser. Use the map or paste coordinates.';render();return}
  const mode=e.mapMode
  e.busy=true;e.error='';render()
  navigator.geolocation.getCurrentPosition(pos=>{
    if(state.editor!==e)return
    e.busy=false
    const {latitude,longitude,accuracy}=pos.coords
    if(!Number.isFinite(accuracy)||accuracy>50){e.error='GPS accuracy is too low (over 50 m). Move outdoors and retry, or place the pin on the map.';render();return}
    if(!window.confirm('Use this GPS position (estimated accuracy '+Math.ceil(accuracy)+' m)? Review the exact entrance on the map.')){render();return}
    e.mapView={center:[longitude,latitude],z:18};e.mapMode=mode;placeCheckpoint(e,[longitude,latitude])
  },()=>{if(state.editor===e){e.busy=false;e.error='Could not get your location. Check browser permission and HTTPS, or use the map.';render()}},{enableHighAccuracy:true,timeout:15000,maximumAge:0})
}
function drawWalkMap(e){
  const pins=routeMapPoints(e.rows),stopPoints=pins.map(p=>p.point)
  const candidate=currentCandidate(e)
  const path=candidate.length?candidate:stopPoints
  const region=el('div',{class:'walk-map-region'})
  if(!pins.length&&!path.length&&!routeEditable(e)){region.append(el('p',{class:'empty'},'Add stop locations to see the route and numbered stop markers.'));return region}
  const fit=mapViewport([...stopPoints,...path],800,400,e.mapView||(!pins.length&&!path.length?{center:[77.5946,12.9716],z:15}:null))
  if(!fit){region.append(el('p',{class:'notice error'},'Locations outside the street map latitude range. Check your coordinates.'));return region}
  const editable=!routeBlocked(e),placing=editable&&e.mapMode!=='browse'
  const wrap=el('div',{class:'walk-map'+(placing?' placing':''),role:'group','aria-label':'Map of route and stops'})
  if(editable){
    const move=(dx,dy,dz=0)=>{e.mapView={center:fit.unproject(400+dx,200+dy),z:Math.max(3,Math.min(19,fit.z+dz))};refreshWalkMap(e)}
    const controls=el('div',{class:'map-navigation','aria-label':'Map navigation'},
      button('−',()=>move(0,0,-1),{'aria-label':'Zoom out',class:'secondary',disabled:fit.z<=3}),
      button('+',()=>move(0,0,1),{'aria-label':'Zoom in',class:'secondary',disabled:fit.z>=19}),
      button('←',()=>move(-200,0),{'aria-label':'Pan west',class:'secondary'}),
      button('↑',()=>move(0,-100),{'aria-label':'Pan north',class:'secondary'}),
      button('↓',()=>move(0,100),{'aria-label':'Pan south',class:'secondary'}),
      button('→',()=>move(200,0),{'aria-label':'Pan east',class:'secondary'}),
      button('Fit pins',()=>{e.mapView=null;refreshWalkMap(e)},{class:'secondary'}))
    region.append(controls)
    if(placing){
      wrap.tabIndex=0;wrap.setAttribute('aria-label',e.mapMode==='route-point'?'Click map to place route point, or press Enter to place at map centre':'Click map to place checkpoint, or press Enter to place at map centre')
      const setPoint=(x,y)=>{e.mapView={center:fit.center,z:fit.z};placeCheckpoint(e,fit.unproject(x,y))}
      wrap.addEventListener('click',ev=>{if(ev.target.closest('a'))return;const rect=wrap.getBoundingClientRect();setPoint((ev.clientX-rect.left)*800/rect.width,(ev.clientY-rect.top)*400/rect.height)})
      wrap.addEventListener('keydown',ev=>{if(ev.key==='Enter'||ev.key===' '){ev.preventDefault();setPoint(400,200)}})
    }
  }
  if(e.street)for(const t of fit.tiles){
    // Normal interactive map view only. Respect browser cache; no prefetch.
    const img=el('img',{class:'walk-map-tile',alt:'',src:'https://tile.openstreetmap.org/'+t.z+'/'+t.x+'/'+t.y+'.png',referrerpolicy:'strict-origin-when-cross-origin',draggable:'false',style:'left:'+t.left/8+'%;top:'+t.top/4+'%;width:32%;height:64%'})
    img.addEventListener('error',()=>img.remove());wrap.append(img)
  }
  const svg=(tag,attrs={})=>{const n=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,v] of Object.entries(attrs))n.setAttribute(key,String(v));return n}
  const canvas=svg('svg',{viewBox:'0 0 800 400',class:'walk-map-overlay',role:'img','aria-label':'Numbered stops and route path'})
  if(path.length>1)canvas.append(svg('polyline',{points:path.map(p=>fit.project(p).join(',')).join(' '),class:candidate.length?'walk-map-path':'walk-map-path approximate',fill:'none'}))
  if(e.mapMode==='route-point'){
    const stride=Math.max(1,Math.ceil(e.points.length/250))
    e.points.forEach((p,i)=>{if(i%stride!==0&&i!==e.points.length-1)return;const [x,y]=fit.project(p);const dot=svg('circle',{'data-route-point':i+1,cx:x,cy:y,r:5,fill:'#b7643e',stroke:'#fffdf7','stroke-width':1.5});const title=svg('title');title.textContent='Route point '+(i+1);dot.append(title);canvas.append(dot)})
  }
  if(e.legMode)for(let i=1;i<e.rows.length;i++){
    for(const [j,cp] of (e.legs.get(legKey(e.rows[i-1],e.rows[i]))||[]).entries()){
      try{
        const [x,y]=fit.project(routePoint(cp.form.lng,cp.form.lat))
        const dot=svg('circle',{'data-navigation-checkpoint':i+'.'+(j+1),cx:x,cy:y,r:6,fill:'#fffdf7',stroke:'#3E6B61','stroke-width':2})
        const title=svg('title');title.textContent='Navigation checkpoint '+i+'.'+(j+1);dot.append(title);canvas.append(dot)
      }catch{}
    }
  }
  for(const p of pins){
    const [x,y]=fit.project(p.point),group=svg('g',{'data-stop-marker':p.index})
    const title=svg('title');title.textContent=p.index+'. '+p.name
    const dot=svg('circle',{cx:x,cy:y,r:14,fill:'#3E6B61',stroke:'#fffdf7','stroke-width':3})
    const label=svg('text',{x,y:y+4,'text-anchor':'middle',fill:'white','font-size':12,'font-weight':700});label.textContent=p.index
    group.append(title,dot,label);canvas.append(group)
  }
  wrap.append(canvas)
  if(e.street)wrap.append(el('a',{class:'walk-map-credit',href:'https://www.openstreetmap.org/copyright',target:'_blank',rel:'noopener noreferrer'},'© OpenStreetMap contributors'))
  region.append(wrap,el('p',{class:'fine map-legend'},candidate.length?(e.legMode?'Ordered checkpoint path • review every bend and crossing before saving':e.routeDirty?'Candidate path • review before saving':'Stored walking path • verify after changes'):'Dashed line: approximate stop connections only — not walking directions.',
    ' · '+candidate.length+' route points · '+pins.length+' of '+e.rows.length+' stops located'+(e.street?'':' · Street background is off.')))
  region.append(el('ol',{class:'map-stops'},pins.map(p=>el('li',{},el('span',{},p.index),p.name))))
  return region
}
function refreshWalkMap(e){const slot=root.querySelector('#walk-map-slot');if(slot&&state.editor===e){slot.replaceChildren(drawWalkMap(e));const toggle=root.querySelector('#street-toggle');if(toggle)toggle.textContent=e.street?'Hide street map':'Show street map'}}
async function saveWalkRoute(e) {
  if(state.editor!==e||routeBlocked(e)||!e.dirty)return
  let bodies,routeBody
  try{
    if(e.batch.length)throw Error('Assign or clear the selected batch before saving.')
    if(e.rows.filter(row=>row.file).length>20)throw Error('Save at most 20 new recordings in one batch. Clear the last selection, save, and wait one minute before adding it.')
    if(e.legMode&&[...e.legTexts.values()].some(text=>text.trim()))throw Error('Add or clear the pasted route checkpoint list before saving.')
    bodies=validateWalkRows(e.rows)
    if(e.legMode){
      if(e.rows.length<2&&e.points.length)throw Error('Keep at least two stops on the saved route, or explicitly replace it with an imported path.')
      if(e.rows.length>=2&&(e.points.length||e.routeDirty||navigationCheckpointCount(e))){
        const points=checkpointPath(e.rows,e.legs)
        const saved=e.tour.route?.coordinates||[]
        routeBody=JSON.stringify(points)!==JSON.stringify(saved)?validateRoute(points):null
      }
    }else routeBody=e.routeDirty?validateRoute(e.points):null
  }catch(ex){e.error=ex.message;render();return}
  const originals=e.tour.stops.filter(s=>!s.archived_at)
  const removed=originals.filter(s=>!e.rows.some(r=>r.id===s.id))
  const replacing=e.rows.filter(r=>(r.file||r.removeAudio)&&routeOriginal(e,r)?.audio_filename)
  if((removed.length||replacing.length)&&!window.confirm('Save '+removed.length+' archived stops and '+replacing.length+' audio replacements/removals? Previous stored media is retained.'))return
  if(routeBody&&!window.confirm('Have you reviewed the actual walking path and stop entrances? Save this route geometry?'))return
  disposeStopEditor(e);e.street=false;e.busy=true;e.error='';e.message='Saving walk route…';render()
  let confirmed=0
  const alive=()=>state.editor===e&&Boolean(state.user)
  async function mutate(action,check){
    const version=e.tour.content_version,tid=e.tour.id
    const result=await action(tid,version)
    if(!alive())throw Error('Editor closed.')
    const next=await api.tour(tid)
    if(!alive())throw Error('Editor closed.')
    if(next.content_version!==version+1||next.draft_editable!==true||next.is_published||!check(next,result))throw Error('Could not confirm the exact saved change.')
    e.tour=next;state.selected=next;state.rows=state.rows.map(r=>r.id===next.id?{...r,...next}:r)
    confirmed++;e.message=confirmed+' changes saved…';render()
    return result
  }
  try{
    for(const s of removed)await mutate((tid,v)=>api.setArchived(tid,s.id,v,true),next=>Boolean(next.stops.find(x=>x.id===s.id)?.archived_at))
    for(const [i,row] of e.rows.entries()){
      const body=bodies[i]
      let existing=routeOriginal(e,row)
      if(existing?.archived_at){
        await mutate((tid,v)=>api.setArchived(tid,row.id,v,false),next=>next.stops.some(s=>s.id===row.id&&!s.archived_at))
        existing=routeOriginal(e,row)
      }
      if(!row.id){
        const created=await mutate((tid,v)=>api.createStop(tid,v,body),(next,result)=>walkRowMatches(next.stops.find(s=>s.id===result.id),body))
        row.id=created.id
      }else if(!walkRowMatches(existing,body)){
        await mutate((tid,v)=>api.updateStop(tid,row.id,v,body),next=>walkRowMatches(next.stops.find(s=>s.id===row.id),body))
      }
    }
    const ids=e.rows.map(r=>r.id)
    if(ids.length&&JSON.stringify(ids)!==JSON.stringify(activeOrder(e.tour.stops))){
      await mutate((tid,v)=>api.reorderStops(tid,v,ids),next=>JSON.stringify(activeOrder(next.stops))===JSON.stringify(ids))
    }
    for(const row of e.rows){
      if(row.file){
        const previous=routeOriginal(e,row)?.audio_filename,file=row.file
        await mutate((tid,v)=>api.uploadAudio(tid,row.id,v,file),(next,result)=>Boolean(result.audio_filename&&result.audio_filename!==previous&&next.stops.find(s=>s.id===row.id)?.audio_filename===result.audio_filename))
        row.file=null
      }else if(row.removeAudio&&routeOriginal(e,row)?.audio_filename){
        await mutate((tid,v)=>api.removeAudio(tid,row.id,v),next=>next.stops.find(s=>s.id===row.id)?.audio_filename===null)
        row.removeAudio=false
      }
    }
    if(routeBody)await mutate((tid,v)=>api.updateRoute(tid,v,routeBody),next=>JSON.stringify(next.route)===JSON.stringify(routeBody))
    e.rows=walkRouteRows(e.tour);e.points=e.tour.route?.coordinates||[];const legs=splitCheckpointLegs(e.rows,e.points);e.legMode=legs!==null;e.legs=legs||new Map();e.legTexts=new Map();e.dirty=false;e.routeDirty=false
    e.message='Walk route saved. '+e.rows.length+' stops · '+e.tour.stops.filter(s=>!s.archived_at&&s.audio_filename).length+' audio recordings attached.'
  }catch(ex){
    if(!alive())return
    // Never blindly retry a partly completed sequence. Confirmed writes remain.
    e.uncertain=true;e.error=ex.message+' '+confirmed+' changes confirmed. Close and reopen the walk to inspect saved changes before retrying.'
  }finally{if(alive()){e.busy=false;render();root.querySelector(e.error?'#walk-route-error':'#walk-route-heading')?.focus()}}
}
// Both methods are visible. The displayed coordinates are the saved pin.
function walkLocationField(e,row,i,blocked,checkpointLabel=null){
  const number=checkpointLabel?'checkpoint '+checkpointLabel:i+1
  const feedback=el('p',{class:'fine location-feedback','aria-live':'polite'})
  const open=el('a',{class:'location-link',target:'_blank',rel:'noopener noreferrer',hidden:true},'Open Maps link')
  const input=el('input',{type:'text',value:row.locationInput||'',placeholder:'Paste Google Maps link',maxlength:4096,autocomplete:'off',spellcheck:'false',disabled:blocked,'aria-label':'Google Maps location '+number})
  const lat=el('input',{type:'text',value:row.form.lat,placeholder:'12.9430',disabled:blocked,'aria-label':'Latitude '+number,inputmode:'decimal',maxlength:15})
  const lng=el('input',{type:'text',value:row.form.lng,placeholder:'77.5700',disabled:blocked,'aria-label':'Longitude '+number,inputmode:'decimal',maxlength:15})
  function sync(result=null,error=''){
    open.hidden=true;open.removeAttribute('href')
    if(result?.url){open.href=result.url;open.hidden=false}
    if(error){feedback.textContent=error+' Link not applied. Save uses the displayed coordinates.';return}
    if(result?.kind==='short'){feedback.textContent='Short share link: open it and paste the full address-bar URL or copy the exact pin’s coordinates. Save uses the displayed coordinates.';return}
    if(result?.kind==='unresolved'){feedback.textContent='No single pin found. Select the exact stop in Maps or enter its coordinates above. Save uses the displayed coordinates.';return}
    if(result?.kind==='point'){feedback.textContent='Pin applied from link. Check it on the map below.';return}
    feedback.textContent=row.form.lat!==''&&row.form.lng!==''?'Using the displayed coordinates. Check the map below.':'Enter both coordinates OR paste a link with an exact pin.'
  }
  input.addEventListener('input',()=>{
    if(routeBlocked(e))return
    try{
      const result=applyWalkLocation(row,input.value)
      lat.value=row.form.lat;lng.value=row.form.lng
      sync(result)
    }catch(ex){sync(null,ex.message)}
    routeTouched(e);refreshWalkMap(e)
  })
  const manual=(field,key)=>field.addEventListener('input',()=>{
    if(routeBlocked(e))return
    row.form[key]=field.value;row.locationInput='';input.value=''
    routeTouched(e);sync();refreshWalkMap(e)
  })
  manual(lat,'lat');manual(lng,'lng')
  // Restoring/rendering an existing row never re-applies or changes its pin.
  try{sync(input.value.trim()?parseGoogleMapsLocation(input.value):null)}catch(ex){sync(null,ex.message)}
  return el('div',{class:'row-location'},
    el('div',{class:'manual-location-fields'},el('label',{class:'fine'},'Latitude',lat),el('label',{class:'fine'},'Longitude',lng)),
    el('span',{class:'location-or'},'OR'),
    el('label',{class:'fine location-map-label'},'Google Maps link',input),
    open,feedback)
}
function renderCheckpointLeg(e,i,blocked){
  const from=e.rows[i],to=e.rows[i+1],key=legKey(from,to)
  if(!e.legs.has(key))e.legs.set(key,[])
  const points=e.legs.get(key),label='Stop '+(i+1)+' to '+(i+2)
  const change=()=>{routeTouched(e,true);render()}
  const move=(from,to)=>{if(blocked||to<0||to>=points.length||from===to)return;const [point]=points.splice(from,1);points.splice(to,0,point);change()}
  const count=[...e.legs.values()].reduce((n,p)=>n+p.length,0)
  const add=()=>{if(blocked)return;if(count+e.rows.length>=5000){e.error='The route can contain at most 5000 total points.';render();return}points.push(newRouteCheckpoint());change()}
  return el('tr',{class:'navigation-leg-row'},el('td',{colspan:5},
    el('section',{class:'navigation-leg','aria-label':'Navigation checkpoints '+label},
      el('div',{class:'navigation-leg-header'},el('strong',{},'Route checkpoints · '+label),
        el('span',{class:'fine'},'No audio · '+points.length+' points')),
      points.map((point,j)=>{
        const number=(i+1)+'.'+(j+1)
        return el('div',{class:'navigation-checkpoint',on:{dragover:ev=>{if(!blocked&&e.checkpointDrag?.key===key)ev.preventDefault()},drop:ev=>{if(e.checkpointDrag?.key!==key)return;ev.preventDefault();move(e.checkpointDrag.index,j);e.checkpointDrag=null}}},
          el('div',{class:'navigation-checkpoint-order'},
            el('span',{class:'drag-handle',draggable:blocked?'false':'true',title:'Drag to reorder checkpoints in this leg',on:{dragstart:ev=>{if(blocked){ev.preventDefault();return}e.checkpointDrag={key,index:j};ev.dataTransfer.setData('text/plain',number)},dragend:()=>{e.checkpointDrag=null}}},'⋮⋮'),
            el('strong',{},number),
            button('↑',()=>move(j,j-1),{class:'secondary','aria-label':'Move checkpoint '+number+' up',disabled:blocked||j===0}),
            button('↓',()=>move(j,j+1),{class:'secondary','aria-label':'Move checkpoint '+number+' down',disabled:blocked||j===points.length-1})),
          walkLocationField(e,point,j,blocked,number),
          readOnlyCheckpointButton(blocked,()=>{points.splice(j,1);change()},number))
      }),
      el('div',{class:'row-actions'},button('+ Add checkpoint',add,{class:'secondary','aria-label':'Add checkpoint between stops '+(i+1)+' and '+(i+2),disabled:blocked})),
      blocked?null:el('details',{class:'quick-import',open:!!e.legTexts.get(key)},el('summary',{},'Paste checkpoint coordinates'),
        el('textarea',{'aria-label':'Checkpoint list '+label,rows:3,maxlength:200000,placeholder:'12.942026,77.569701\n12.942164,77.569875',on:{input:ev=>{e.legTexts.set(key,ev.target.value);routeTouched(e,true)}}},e.legTexts.get(key)||''),
        button('Add pasted checkpoints',()=>{if(routeBlocked(e))return;try{
          const entries=parseLegCheckpointList(e.legTexts.get(key)||'')
          if(count+entries.length+e.rows.length>5000)throw Error('The route can contain at most 5000 total points.')
          points.push(...entries.map(newRouteCheckpoint));e.legTexts.delete(key);change()
        }catch(ex){e.error=ex.message;render()}},{class:'secondary','aria-label':'Add pasted checkpoints '+label}),
        button('Clear list',()=>{e.legTexts.delete(key);change()},{class:'secondary'})))))
}
function readOnlyCheckpointButton(blocked,remove,number){
  return button('Remove',remove,{class:'secondary danger','aria-label':'Remove checkpoint '+number,disabled:blocked})
}
function renderWalkRoute(e){
  const blocked=routeBlocked(e),readOnly=!routeEditable(e)
  const panel=el('section',{class:'panel editor-panel walk-route-panel','aria-labelledby':'walk-route-heading'},
    el('div',{class:'panel-title'},el('div',{},el('h2',{id:'walk-route-heading',tabindex:'-1'},'Walk route'),el('p',{class:'muted'},e.tour.name)),button('Back to walk',()=>routeClose(e),{class:'secondary',disabled:e.busy})),
    readOnly?notice('This version is read-only. Create a separate draft to edit it.'):null,
    e.error?el('p',{id:'walk-route-error',tabindex:'-1',role:'alert',class:'notice error'},e.error):null,
    notice(e.message))
  panel.append(renderBasavanagudiSetup(e,blocked)||document.createTextNode(''))
  panel.append(el('p',{class:'fine location-editor-help'},'Set your audio stops and add navigation-only checkpoints between them. Each checkpoint shapes the saved walking path; it does not create a customer stop.'))
  if(!e.legMode&&!readOnly)panel.append(el('div',{class:'navigation-legacy'},el('p',{class:'fine'},'This walk uses a separately authored route. Keep it, or switch to checkpoint editing to define a replacement.'),button('Edit checkpoints between stops',()=>enableLegMode(e),{class:'secondary',disabled:blocked})))
  if(!readOnly){
    const modes=[['browse','Browse map'],['append','Add audio stops by click'],['route-point','Draw route points'],...e.rows.map((row,i)=>[row.key,'Move '+(i+1)+'. '+(row.form.name||'Unnamed stop')])]
    if(!modes.some(([key])=>key===e.mapMode))e.mapMode='browse'
    panel.append(el('section',{class:'quick-checkpoints','aria-label':'Quick checkpoint builder'},
      el('h3',{},'Quick audio stop builder'),
      el('p',{class:'fine'},'Locate audio stops using the map, GPS or a list. Navigation-only checkpoints belong between stops in the table.'),
      el('div',{class:'quick-map-actions'},el('label',{},'Map action',el('select',{'aria-label':'Map action',disabled:blocked,on:{change:ev=>{const mode=ev.target.value;if(mode==='route-point'&&e.legMode){if((currentCandidate(e).length||navigationCheckpointCount(e)||[...e.legTexts.values()].some(text=>text.trim()))&&!window.confirm('Switch to drawing a continuous path? Valid checkpoints will become route geometry; incomplete or unapplied entries will be discarded.')){render();return}const candidate=currentCandidate(e);useManualPath(e,candidate);e.routeDirty=candidate.length>0;if(candidate.length)routeTouched(e,true);}e.mapMode=mode;render()}}},modes.map(([key,label])=>el('option',{value:key,selected:key===e.mapMode},label)))),
        button('Use my GPS',()=>captureCheckpointLocation(e),{class:'secondary',disabled:blocked||e.mapMode==='browse'})),
      e.mapMode==='route-point'?el('p',{class:'fine'},'Click every bend, junction, crossing and checkpoint entrance from start to finish. Route points do not create audio checkpoints.'):e.mapMode!=='browse'?el('p',{class:'fine'},'Use the street map to locate the exact entrance, then click to place the pin. You can also use the map centre with Enter.'):null,
      e.mapMode==='route-point'?el('div',{class:'route-draw-tools'},
        button('Start new path',()=>{if(e.points.length&&!window.confirm('Replace the current draft path? Checkpoints remain unchanged.'))return;e.points=[];e.routeDirty=true;routeTouched(e,true);render()},{class:'secondary',disabled:blocked}),
        button('Undo last route point',()=>{if(!e.points.length)return;e.points.pop();e.routeDirty=true;routeTouched(e,true);render()},{class:'secondary',disabled:blocked||!e.points.length}),
        button('Restore saved path',()=>{if(!e.routeDirty)return;if(!window.confirm('Discard unsaved path edits? Checkpoints remain unchanged.'))return;e.points=e.tour.route?.coordinates?.map(p=>[...p])||[];e.legMode=false;e.legs=new Map();e.legTexts=new Map();e.routeDirty=false;e.mapView=null;routeTouched(e,true);render()},{class:'secondary',disabled:blocked||!e.routeDirty}),
        el('span',{class:'fine'},e.points.length+' route points')):null,
      el('details',{class:'quick-import',open:!!e.bulkText},el('summary',{},'Import audio stops in bulk'),
        el('label',{for:'checkpoint-list'},'Paste names and coordinates (CSV, tabs, or latitude/longitude notes)'),
        el('textarea',{id:'checkpoint-list',rows:4,maxlength:200000,placeholder:'Water tank,12.942026,77.569701\nDVG umbrella,12.942164,77.569875',disabled:blocked,on:{input:ev=>{e.bulkText=ev.target.value}}},e.bulkText),
        button('Add audio stops from list',()=>importCheckpointText(e),{class:'secondary',disabled:blocked}),
        el('label',{for:'checkpoint-gpx'},'Import GPX audio-stop waypoints'),
        el('input',{id:'checkpoint-gpx',type:'file',accept:'.gpx,application/gpx+xml',disabled:blocked,on:{change:ev=>importCheckpointWaypoints(e,ev.target.files[0])}}),
        el('p',{class:'fine'},'Only explicit GPX waypoints become audio stops. Import the actual path separately below. Existing stops are preserved.'))))
  }
  panel.append(el('div',{class:'map-header'},el('h3',{},'Route map'),button(e.street?'Hide street map':'Show street map',()=>{e.street=!e.street;render()},{id:'street-toggle',class:'secondary',disabled:e.busy})),
    el('div',{id:'walk-map-slot'},drawWalkMap(e)))
  const count=el('input',{id:'stop-count',type:'number',min:0,max:200,step:1,value:e.rows.length,disabled:blocked})
  panel.append(el('div',{class:'route-toolbar'},el('label',{for:'stop-count'},'Number of stops'),count,
    button('Set stops',()=>setStopCount(e,count.value),{class:'secondary',disabled:blocked}),button('+ Add stop',()=>setStopCount(e,String(e.rows.length+1)),{class:'secondary',disabled:blocked||e.rows.length>=200})))
  count.addEventListener('keydown',ev=>{if(ev.key==='Enter'){ev.preventDefault();setStopCount(e,count.value)}})
  const rows=el('tbody')
  for(const [i,row] of e.rows.entries()){
    const stored=routeOriginal(e,row),name=row.form.name||'stop '+(i+1)
    const code=isBasavanagudiPreset(e.tour)?basavanagudiCodeForRow(row):null
    const field=(key,label)=>el('input',{value:row.form[key],disabled:blocked,'aria-label':label+' '+(i+1),inputmode:key==='name'?'text':'decimal',maxlength:key==='name'?255:15,on:{input:ev=>{row.form[key]=ev.target.value;routeTouched(e);refreshWalkMap(e)}}})
    const pick=el('input',{type:'file',accept:NARRATION_ACCEPT,'aria-label':'Audio file '+(i+1),disabled:blocked,on:{change:ev=>assignRouteFile(e,row,ev.target.files[0])}})
    const audio=el('div',{class:'row-audio'},
      el('span',{class:'fine'},row.removeAudio?'Will remove audio':row.file?row.file.name:stored?.audio_filename?'Audio attached':'No audio'),
      readOnly?null:pick,
      el('div',{class:'row-actions'},
        button('Preview',()=>previewRouteAudio(e,row),{class:'secondary','aria-label':'Preview audio '+(i+1),disabled:e.busy||e.uncertain||row.removeAudio||(!row.file&&!stored?.audio_filename)}),
        row.file?button('Clear file',()=>{disposeStopEditor(e);row.file=null;routeTouched(e);render()},{class:'secondary',disabled:blocked}):null,
        stored?.audio_filename&&!row.file?button(row.removeAudio?'Undo remove':'Remove audio',()=>{disposeStopEditor(e);row.removeAudio=!row.removeAudio;routeTouched(e);render()},{class:'secondary danger','aria-label':(row.removeAudio?'Undo audio removal ':'Remove audio ')+(i+1),disabled:blocked}):null),
      e.audioUrl&&e.audioKey===row.key?el('audio',{controls:true,preload:'metadata',src:e.audioUrl,'aria-label':'Stop audio '+(i+1)}):null)
    const handle=el('span',{class:'drag-handle',draggable:!blocked?'true':'false',title:'Drag to reorder',on:{dragstart:ev=>{if(blocked){ev.preventDefault();return}e.dragKey=row.key;ev.dataTransfer.setData('text/plain',row.key)},dragend:()=>{e.dragKey=null}}},'⋮⋮')
    rows.append(el('tr',{class:'route-stop-row','data-row-key':row.key,on:{dragover:ev=>{if(!blocked&&e.dragKey)ev.preventDefault()},drop:ev=>{ev.preventDefault();const from=e.rows.findIndex(r=>r.key===e.dragKey);e.dragKey=null;moveRouteRow(e,from,i)}}},
      el('td',{},el('div',{class:'row-order'},handle,el('strong',{},i+1),code?el('span',{class:'stop-source-code'},code):null,el('div',{class:'row-actions'},button('↑',()=>moveRouteRow(e,i,i-1),{class:'secondary','aria-label':'Move '+name+' up',disabled:blocked||i===0}),button('↓',()=>moveRouteRow(e,i,i+1),{class:'secondary','aria-label':'Move '+name+' down',disabled:blocked||i===e.rows.length-1})))),
      el('td',{},field('name','Stop name')),el('td',{},walkLocationField(e,row,i,blocked)),el('td',{},audio),
      el('td',{},button('Remove',()=>removeRouteRow(e,row),{class:'secondary danger','aria-label':'Remove stop '+(i+1),disabled:blocked}))))
    if(e.legMode&&i<e.rows.length-1)rows.append(renderCheckpointLeg(e,i,blocked))
  }
  panel.append(el('div',{class:'table-wrap route-table-wrap',tabindex:'0',role:'region','aria-label':'Walk stops table'},el('table',{class:'route-stop-table'},el('thead',{},el('tr',{},['No.','Stop name','Location — coordinates or Google Maps','Audio',''].map(h=>el('th',{scope:'col'},h)))),rows)))
  if(!e.rows.length)panel.append(el('p',{class:'empty'},'Choose a stop count or add your first stop.'))
  if(!readOnly){
    panel.append(el('div',{class:'route-batch'},el('label',{for:'bulk-audio'},'Upload multiple audio files'),el('input',{id:'bulk-audio',type:'file',accept:NARRATION_ACCEPT,multiple:true,disabled:blocked||!e.rows.length,on:{change:ev=>chooseBatch(e,Array.from(ev.target.files))}}),
      el('p',{class:'fine'},'MP3, M4A, MP4 (audio only), AAC, WAV or Ogg. Up to 20 files at once, 25 MB each. Assign each file to its correct stop. If local preview is unsupported, save to convert the file for playback.')))
    if(e.batch.length)panel.append(el('div',{class:'batch-assign'},isBasavanagudiPreset(e.tour)?el('p',{class:'fine'},'Matches from BS filenames are suggested. Review every assignment, especially BS7.5, before choosing Assign files.'):null,e.batch.map((b,i)=>el('div',{class:'batch-row'},el('span',{},b.file.name),
      el('select',{'aria-label':'Assign file '+(i+1),disabled:blocked,on:{change:ev=>{b.key=ev.target.value}}},el('option',{value:'',selected:!b.key},'Choose stop'),e.rows.map((r,j)=>el('option',{value:r.key,selected:b.key===r.key},(j+1)+'. '+(r.form.name||'Unnamed stop')+(isBasavanagudiPreset(e.tour)&&basavanagudiCodeForRow(r)?' · '+basavanagudiCodeForRow(r):'')))))),
      el('div',{class:'editor-actions'},button('Assign files',()=>applyBatch(e),{class:'primary',disabled:blocked}),button('Clear batch',()=>{e.batch=[];render()},{class:'secondary',disabled:blocked}))))
  }
  const archived=e.tour.stops.filter(s=>s.archived_at&&!e.rows.some(r=>r.id===s.id))
  if(archived.length&&!readOnly)panel.append(el('details',{class:'route-archived'},el('summary',{},'Archived stops ('+archived.length+')'),archived.map(s=>el('div',{class:'batch-row'},el('span',{},s.name),button('Restore',()=>{e.rows.push({key:s.id,id:s.id,form:stopFields(s),file:null,removeAudio:false});routeTouched(e);render()},{class:'secondary','aria-label':'Restore '+s.name,disabled:blocked||e.rows.length>=200})))))

  if(!readOnly)panel.append(el('div',{class:'route-path-tools'},
    el('details',{class:'quick-import',open:!!e.routeText},el('summary',{},'Paste ordered route coordinates'),
      el('label',{for:'route-point-list'},'Route points (latitude, longitude, one per line)'),
      el('textarea',{id:'route-point-list',rows:5,maxlength:500000,placeholder:'12.942205,77.570371\n12.942026,77.569701\n12.942251,77.569782',disabled:blocked,on:{input:ev=>{e.routeText=ev.target.value}}},e.routeText),
      button('Replace path from list',()=>importRoutePoints(e),{class:'secondary',disabled:blocked}),
      el('p',{class:'fine'},'Include every intended bend and stop entrance in walking order. These points connect directly; they do not snap to streets. Importing replaces the current path, without adding audio stops.')),
    el('div',{class:'edit-field'},el('label',{for:'walk-gpx'},'Import verified GPX route'),el('input',{id:'walk-gpx',type:'file',accept:'.gpx,application/gpx+xml',disabled:blocked,on:{change:ev=>importWalkPath(e,ev.target.files[0])}})),button('Generate walking route',()=>generateWalkPath(e),{class:'secondary',disabled:blocked||e.legMode||!routerEndpoint()||e.rows.length<2}),!routerEndpoint()?el('p',{class:'fine'},'Automatic walking directions require an approved routing provider. You can import a verified GPX route now.'):null),
    el('div',{class:'editor-actions route-save'},button(e.busy?'Saving…':'Save walk route',()=>saveWalkRoute(e),{id:'save-walk-route',class:'primary',disabled:blocked||!e.dirty}),button('Cancel changes',()=>routeClose(e),{class:'secondary',disabled:e.busy})))
  return panel
}

// A content rehearsal, not a real purchased walk or GPS session.
function openWalkerPreview(tour, focusPublication=false){
  if(!state.user||state.editor||state.actionBusy||tour.archived_at||!Array.isArray(tour.stops))return
  state.editor={kind:'preview',tour,step:-1,busy:false,dirty:false,uncertain:false,ack:false,error:'',message:'',audioUrl:null}
  render();root.querySelector(focusPublication?'#publication-heading':'#preview-heading')?.focus()
}
function previewStops(tour){return tour.stops.filter(s=>!s.archived_at).sort((a,b)=>a.order_index-b.order_index)}
function previewStep(e,step){if(e.busy)return;disposeStopEditor(e);e.step=step;e.error='';render();root.querySelector('#preview-content')?.focus()}
async function previewNarration(e,stop){
  if(e.busy||!stop.audio_filename)return
  e.busy=true;e.error='';disposeStopEditor(e);render()
  try{const blob=await api.previewAudio(e.tour.id,stop.id);if(state.editor===e&&state.user)e.audioUrl=URL.createObjectURL(blob)}
  catch(ex){if(state.editor===e)e.error=ex.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
async function changePublication(e,publish){
  if(state.editor!==e||e.busy||e.uncertain||!e.ack)return
  if(publish&&publicationBlockers(e.tour).length)return
  if(!publish&&e.tour.is_published!==true)return
  if(!window.confirm(publish?'Publish this version to the public catalogue and notify eligible walkers?':'Withdraw this walk from the catalogue? Only walks without any purchase or session records can be withdrawn here.'))return
  e.busy=true;e.ack=false;e.error='';e.message='';disposeStopEditor(e);render()
  try{
    const result=await api.setPublication(e.tour.id,e.tour.content_version,publish)
    if(state.editor!==e||!state.user)return
    const latest=await api.tour(result.id)
    if(state.editor!==e||!state.user)return
    if(latest.is_published!==publish||latest.content_version!==result.content_version)throw Error('Publication state changed after the request.')
    e.tour=latest;e.step=-1;e.message=publish?'Walk published.':'Walk withdrawn.';state.selected=latest;state.rows=state.rows.map(r=>r.id===latest.id?{...r,...latest}:r)
  }catch(ex){
    if(state.editor!==e)return
    e.uncertain=true;e.error=ex.message+' Publication is paused. Close and reopen the walk to check its current state before retrying.'
  }finally{if(state.editor===e){e.busy=false;render();root.querySelector(e.error?'#preview-error':'#preview-heading')?.focus()}}
}
function renderWalkerPreview(e){
  const d=e.tour,stops=previewStops(d),s=stops[e.step],blocked=e.busy||e.uncertain
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'preview-heading'},el('div',{class:'panel-title'},el('h2',{id:'preview-heading',tabindex:'-1'},'Walker preview'),el('span',{class:'status '+(d.is_published?'live':'draft')},(d.is_published?'Published':'Draft')+' · v'+d.content_version)),el('p',{class:'muted'},'Content rehearsal only. No booking, charge, GPS event or walk session is created. This is not the exact walker app layout.'))
  if(e.error)panel.append(el('p',{id:'preview-error',role:'alert',tabindex:'-1',class:'notice error'},e.error))
  if(e.message)panel.append(notice(e.message))
  const content=el('article',{class:'walker-rehearsal',id:'preview-content',tabindex:'-1'})
  if(e.step<0){
    content.append(el('p',{class:'eyebrow'},'Catalogue preview'),el('h3',{},d.name),el('p',{class:'muted'},[d.city,d.theme,d.difficulty].filter(Boolean).join(' · ')),el('p',{class:'description'},d.description||'No description yet.'),el('p',{},[d.is_free?'Free walk':formatMoney(d.price_paise),d.duration_min?d.duration_min+' min':null,d.distance_km?d.distance_km+' km':null,stops.length+' stops'].filter(Boolean).join(' · ')),el('p',{class:'fine'},d.start_point?'Starts at '+d.start_point:'Starting point not specified'),button('Rehearse first stop',()=>previewStep(e,0),{class:'primary',disabled:e.busy||!stops.length}))
  }else if(s){
    content.append(el('p',{class:'eyebrow'},'Simulated arrival · '+(e.step+1)+' of '+stops.length),el('h3',{},s.name),el('p',{class:'fine'},'Location: '+s.lat+', '+s.lng+' · trigger '+s.trigger_radius_m+' m'),button(e.busy?'Working…':'Load rehearsal audio',()=>previewNarration(e,s),{class:'secondary',disabled:e.busy||!s.audio_filename}))
    if(e.audioUrl)content.append(el('audio',{src:e.audioUrl,controls:true,preload:'metadata','aria-label':'Rehearsal narration',class:'stop-audio'}))
    content.append(el('div',{class:'editor-actions'},button('Previous stop',()=>previewStep(e,e.step-1),{class:'secondary',disabled:e.busy}),button(e.step===stops.length-1?'Finish rehearsal':'Next stop',()=>previewStep(e,e.step+1),{class:'primary',disabled:e.busy})))
  }else content.append(el('h3',{},'Rehearsal complete'),el('p',{},'No walker progress or licence was consumed.'),button('Return to catalogue preview',()=>previewStep(e,-1),{class:'secondary'}))
  const publishing=d.is_published!==true
  const issues=publishing?publicationBlockers(d):(Array.isArray(d.problems)?d.problems:[])
  panel.append(content,el('h3',{id:'publication-heading',tabindex:'-1'},'Publication readiness'),issues.length?el('ul',{class:'blockers'},issues.map(p=>el('li',{},p))):notice('No publishing blockers reported by the server.'),el('p',{class:'fine'},Array.isArray(d.route?.coordinates)?d.route.coordinates.length+' stored route points. Confirm the actual walked path before publishing.':'No recorded route. Verify navigation before publishing.'))
  if(publishing||(!d.archived_at&&d.is_published===true)){
    const unavailable=blocked||(publishing&&issues.length>0)
    const action=publishing?'Publish walk':'Withdraw walk'
    const submit=button(action,()=>changePublication(e,publishing),{id:'publication-submit',class:'primary',disabled:unavailable||!e.ack})
    panel.append(el('p',{class:'fine'},publishing?'Before publishing, verify the real route, stop locations, narration, timings and price. The walk will become publicly bookable; live content is then protected.':'Withdrawal hides the walk and prevents new downloads. The server rejects withdrawal if any purchase or session exists. Republishing is deferred until version safety is implemented.'),el('label',{class:'edit-check'},el('input',{type:'checkbox',checked:e.ack,disabled:unavailable,on:{change:ev=>{e.ack=ev.target.checked;submit.disabled=unavailable||!e.ack}}}),publishing?'I reviewed this version and intend to publish it.':'I intend to withdraw this walk.'),submit)
    if(publishing&&issues.length)panel.append(el('p',{class:'fine'},'Resolve the issues above, then close and reopen this walk to review the saved changes.'))
  }else panel.append(el('p',{class:'fine'},'Live content is protected.'))
  panel.append(el('div',{class:'editor-actions'},button('Close preview',()=>{const id=d.id;if(leaveEditor())openTour(id)},{class:'secondary',disabled:e.busy})))
  return panel
}
const walkStatus = r => r.archived_at ? 'archived' : r.is_published ? 'live' : r.coming_soon ? 'soon' : 'draft'
const statusLabel = r => ({archived:'Archived',live:'Published',soon:'Coming soon',draft:'Draft'})[walkStatus(r)]
async function catalogueAction(d, action) {
  if(state.actionBusy || state.editor) return
  const prompt = action==='copy'?'Create a separate editable draft? The original remains unchanged.':action==='archive'?'Remove this walk from discovery and prevent new bookings? Existing purchases and audio are retained.':'Restore this walk to its previous visibility?'
  if(!window.confirm(prompt))return
  const currentView=viewVersion
  state.actionBusy=true;state.notice='';render()
  try{
    const result=action==='copy'?await api.copyDraft(d.id,d.content_version):await api.changeArchive(d.id,d.content_version,action==='archive')
    if(!state.user||viewVersion!==currentView)return
    state.actionBusy=false
    state.notice=action==='copy'?'Separate draft created.':action==='archive'?'Walk archived. Existing bookings are preserved.':'Walk restored.'
    await loadSection('walks',0)
    if(state.user&&action==='copy')await openTour(result.id)
  }catch(err){if(state.user&&viewVersion===currentView){state.selected={id:d.id,error:err.message+' Reload the walk to confirm its current state.'};}}
  finally{if(state.user&&viewVersion===currentView){state.actionBusy=false;render()}}
}
const cell = value => el('td', {}, value ?? '—')
function table(headers, rows) {
  return el('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Results table' }, el('table', {}, el('thead', {}, el('tr', {}, headers.map(h => el('th', { scope: 'col' }, h)))), el('tbody', {}, rows)))
}
function filteredRows() {
  const q = state.query.trim().toLowerCase()
  return state.rows.filter(r => (state.status === 'all' || state.status === walkStatus(r)) && (!q || String(r.name ?? '').toLowerCase().includes(q) || String(r.city ?? '').toLowerCase().includes(q)))
}
async function openWalkField(row,field){
  await openTour(row.id)
  const d=state.selected
  if(!d||d.id!==row.id||d.loading||d.error||state.editor)return
  if(field==='route')openWalkRoute(d)
  else if(field==='status'&&d.is_published)openWalkerPreview(d)
  else if(d.draft_editable===true&&!d.is_published)openEditor(d)
}
function walkTable() {
  const rows = filteredRows()
  return rows.length ? table(['Walk', 'Status', 'Stops', 'Price', 'Actions'], rows.map(r => el('tr', {}, cell(button(r.name ?? 'Untitled', () => openTour(r.id), { class: 'text-button', 'data-tour': r.id })), cell(button(statusLabel(r),()=>openWalkField(r,'status'),{class:'status '+walkStatus(r),'aria-label':'Change status for '+r.name,disabled:state.actionBusy||Boolean(r.archived_at)})), cell(button(String(r.stop_count??0),()=>openWalkField(r,'route'),{class:'text-button','aria-label':'Stops for '+r.name,disabled:state.actionBusy})), cell(button(formatMoney(r.price_paise),()=>openWalkField(r,'price'),{class:'text-button','aria-label':'Price for '+r.name,disabled:state.actionBusy||Boolean(r.archived_at)})),cell(el('div',{class:'row-actions'},button('Edit',()=>openTour(r.id),{class:'secondary','aria-label':'Edit '+r.name,disabled:state.actionBusy}),button(r.archived_at?'Restore':'Remove',()=>catalogueAction(r,r.archived_at?'restore':'archive'),{class:'secondary danger','aria-label':(r.archived_at?'Restore ':'Remove ')+r.name,disabled:state.actionBusy})))))) : el('p', { class: 'empty' }, 'No walks match this page. Change filters or go to another page.')
}
function openPhotoEditor(tour) {
  if(!state.user||state.editor||state.actionBusy||!tour.draft_editable||tour.is_published) return
  state.editor={kind:'photos',tour,dirty:false,busy:false,uncertain:false,error:'',message:'',photoUrl:null,previewSlot:null}
  render();root.querySelector('#photo-heading')?.focus()
}
async function photoOperation(e, slot, action, file=null) {
  if(e.busy||e.uncertain) return
  if(action==='upload' && !window.confirm('Upload a photo you own or have permission to use? This replaces any image in this slot.'))return
  if(action==='remove' && !window.confirm('Remove this photo from the walk?'))return
  e.busy=true;e.error='';e.message='';disposeStopEditor(e);render()
  try {
    if(action==='preview'){
      const blob=await api.previewPhoto(e.tour.id,slot)
      if(state.editor===e && state.user){e.photoUrl=URL.createObjectURL(blob);e.previewSlot=slot}
    }else{
      const next=await (action==='upload'?api.uploadPhoto(e.tour.id,slot,e.tour.content_version,file):api.removePhoto(e.tour.id,slot,e.tour.content_version))
      if(state.editor!==e||!state.user)return
      e.tour=next;state.selected=next;state.rows=state.rows.map(row=>row.id===next.id?{...row,...next}:row)
      e.message=action==='upload'?'Photo saved.':'Photo removed.'
      e.uncertain=next.draft_editable!==true
    }
  }catch(error){
    if(state.editor!==e)return
    e.error=error.message
    if(action!=='preview'&&(!error.status||error.status===409||error.status>=500)){e.uncertain=true;e.error+=' Close and reopen the walk before retrying.'}
  }finally{if(state.editor===e){e.busy=false;render();root.querySelector('#photo-heading')?.focus()}}
}
function renderPhotoEditor(e) {
  const blocked=e.busy||e.uncertain||!e.tour.draft_editable
  const gallery=e.tour.gallery_images||[]
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'photo-heading'},
    el('div',{class:'panel-title'},el('h2',{id:'photo-heading',tabindex:'-1'},'Manage walk photos'),el('span',{class:'status draft'},'Draft · v'+e.tour.content_version)),
    el('p',{class:'muted'},e.tour.name+' · Cover and up to three gallery photos. JPEG, PNG or WebP, max 8 MB and 16 megapixels; new photos are stored as optimized WebP. Coming-soon listings display saved photos publicly immediately.'),
    notice(e.error,true),notice(e.message))
  const cards=el('div',{class:'photo-editor-grid'})
  for(const [slot,label,value,enabled] of [['cover','Cover photo',e.tour.cover_image,true],...Array.from({length:3},(_,i)=>['gallery-'+(i+1),'Gallery photo '+(i+1),gallery[i],i<=gallery.length])]){
    const input=el('input',{type:'file',accept:'.jpg,.jpeg,.png,.webp',id:'file-'+slot,disabled:blocked||!enabled,'aria-label':'Choose '+label})
    const upload=button(value?'Replace photo':'Upload photo',()=>{const file=input.files?.[0];if(file)photoOperation(e,slot,'upload',file)},{class:'primary',disabled:true})
    input.addEventListener('change',()=>{upload.disabled=blocked||!enabled||!input.files?.length})
    cards.append(el('article',{class:'photo-editor-card'},el('h3',{},label),el('p',{class:'fine'},value?'Photo attached':enabled?'No photo yet':'Fill earlier gallery slots first'),
      e.photoUrl&&e.previewSlot===slot?el('img',{src:e.photoUrl,alt:label+' preview',class:'admin-photo-preview'}):null,
      input,el('div',{class:'editor-actions'},upload,
      value?button('Preview photo',()=>photoOperation(e,slot,'preview'),{class:'secondary',disabled:blocked||!/^tours\//.test(value)}):null,
      value?button('Remove photo',()=>photoOperation(e,slot,'remove'),{class:'secondary danger',disabled:blocked}):null)))
  }
  panel.append(cards,button('Close photo editor',()=>{const id=e.tour.id;if(leaveEditor())openTour(id)},{class:'secondary',disabled:e.busy}))
  return panel
}

async function openQuestEditor(tour) {
  if(!state.user||state.editor||state.actionBusy)return
  const e={kind:'quests',tour,data:null,rows:[],busy:true,dirty:false,uncertain:false,error:'',message:''}
  state.editor=e;render()
  try{
    const data=await api.getQuests(tour.id)
    if(state.editor!==e||!state.user)return
    e.data=data;e.rows=data.quests.map(q=>questForm(q))
  }catch(error){if(state.editor===e)e.error=error.message}
  finally{if(state.editor===e){e.busy=false;render();root.querySelector('#quests-heading')?.focus()}}
}
function questsBlocked(e){return e.busy||e.uncertain||!e.data?.draft_editable}
function questTouched(e){
  e.dirty=true;e.error='';e.message=''
  const save=root.querySelector('#save-quests');if(save&&!questsBlocked(e))save.disabled=false
  root.querySelectorAll('[data-reference-upload]').forEach(btn=>{btn.disabled=true})
}
function closeQuests(e){const id=e.tour.id;if(leaveEditor())openTour(id)}
async function saveQuests(e){
  if(state.editor!==e||questsBlocked(e)||!e.dirty)return
  let body
  try{body=validateQuestDraft(e.rows,e.data.stops)}
  catch(err){e.error=err.message;render();root.querySelector('#quest-error')?.focus();return}
  if(!window.confirm('Save these quests and their stamp-piece order?'))return
  e.busy=true;e.error='';e.message='';render()
  try{
    const saved=await api.replaceQuests(e.tour.id,e.data.content_version,body)
    if(state.editor!==e||!state.user)return
    e.data=saved;e.rows=saved.quests.map(q=>questForm(q));e.dirty=false
    state.rows=state.rows.map(r=>r.id===saved.tour_id?{...r,content_version:saved.content_version}:r)
    e.message='Quests saved. '+saved.quests.length+' stamp pieces.'
  }catch(error){
    if(state.editor!==e)return
    e.error=error.message
    if(!error.status||(error.status>=200&&error.status<300)||error.status===409||error.status>=500){e.uncertain=true;e.error+=' Close and reopen this walk before retrying.'}
  }finally{if(state.editor===e){e.busy=false;render();root.querySelector(e.error?'#quest-error':'#quests-heading')?.focus()}}
}
function moveQuest(e,i,delta){
  if(questsBlocked(e)||i+delta<0||i+delta>=e.rows.length)return
  ;[e.rows[i],e.rows[i+delta]]=[e.rows[i+delta],e.rows[i]]
  questTouched(e);render()
}
async function referenceOperation(e,q,action,file,metadata){
  if(state.editor!==e||e.busy||e.uncertain||!state.user)return
  if(action==='upload'&&(questsBlocked(e)||e.dirty))return
  e.busy=true;e.error='';e.message='';render()
  try{
    if(action==='preview'){
      const blob=await api.previewQuestReference(e.tour.id,q.id)
      if(state.editor!==e||!state.user)return
      if(e.photoUrl)URL.revokeObjectURL(e.photoUrl)
      e.photoUrl=URL.createObjectURL(blob);e.previewSlot=q.id
    }else{
      const saved=await api.attachQuestReference(e.tour.id,q.id,e.data.content_version,file,metadata)
      if(state.editor!==e||!state.user)return
      if(e.photoUrl)URL.revokeObjectURL(e.photoUrl)
      e.photoUrl=null;e.previewSlot=null;e.data=saved;e.rows=saved.quests.map(x=>questForm(x))
      state.rows=state.rows.map(r=>r.id===saved.tour_id?{...r,content_version:saved.content_version}:r)
      e.message='Historical reference and credit saved.'
    }
  }catch(error){
    if(state.editor!==e)return
    e.error=error.message
    if(action==='upload'&&(!error.status||error.status===409||error.status>=500)){e.uncertain=true;e.error+=' Close and reopen this walk before retrying.'}
  }finally{if(state.editor===e){e.busy=false;render()}}
}
function renderHistoricalReference(e,q,prefix,blocked){
  const ref=q.historical_reference, saved=e.data.quests.some(x=>x.id===q.id&&x.kind==='historical_photo')
  const panel=el('div',{class:'photo-editor-card'},el('h3',{},'Historical reference'),
    ref?el('p',{class:'fine'},ref.title+' · '+ref.era+' · '+ref.credit+' · '+ref.rights):el('p',{class:'fine'},'Publishing requires a licensed historical reference.'),
    ref&&e.photoUrl&&e.previewSlot===q.id?el('img',{src:e.photoUrl,alt:'Historical reference preview',class:'admin-photo-preview'}):null,
    ref?button('Preview historical photo',()=>referenceOperation(e,q,'preview'),{class:'secondary',disabled:e.busy||e.uncertain}):null)
  if(blocked)return panel
  if(!saved||e.dirty){panel.append(el('p',{class:'fine'},'Save quest changes before attaching or replacing its reference.'));return panel}
  const values={}
  for(const [key,label,max] of [['title','Historical image title',200],['era','Date or era (e.g. c. 1920)',80],['credit','Creator / collection / attribution',300],['source_url','HTTPS source URL',1000],['rights_note','Public rights details, license version/link and modification credit',500]]){
    const input=el('input',{id:prefix+'ref-'+key,value:ref?.[key]||'',maxlength:max,type:key==='source_url'?'url':'text'})
    values[key]=input;panel.append(el('div',{class:'edit-field'},el('label',{for:prefix+'ref-'+key},label),input))
  }
  const rights=el('select',{id:prefix+'ref-rights'},[['','Choose rights basis'],['public_domain','Public domain'],['cc0','CC0'],['cc_by','CC BY'],['cc_by_sa','CC BY-SA'],['written_permission','Written permission']].map(([v,label])=>el('option',{value:v,selected:(ref?.rights||'')===v},label)))
  const file=el('input',{id:prefix+'ref-file',type:'file',accept:'image/jpeg,image/png,image/webp'})
  const confirm=el('input',{type:'checkbox',id:prefix+'ref-confirm'})
  const upload=button(ref?'Replace reference':'Attach reference',()=>{
    const metadata=Object.fromEntries(Object.entries(values).map(([k,input])=>[k,input.value.trim()]))
    metadata.rights=rights.value
    if(!file.files?.[0]||!confirm.checked||Object.values(metadata).some(v=>!v)){window.alert('Choose a photo, complete all source details and confirm display rights.');return}
    if(!window.confirm('Store this licensed reference and public attribution?'))return
    referenceOperation(e,q,'upload',file.files[0],metadata)
  },{class:'primary','data-reference-upload':'true'})
  panel.append(el('div',{class:'edit-field'},el('label',{for:prefix+'ref-rights'},'Rights basis'),rights),
    el('div',{class:'edit-field'},el('label',{for:prefix+'ref-file'},'Historical image file'),file),
    el('label',{for:prefix+'ref-confirm'},confirm,' I confirm permission to display and resize this image, with the required credit. Do not include confidential agreement text.'),upload)
  if(ref)panel.append(button('Detach reference',()=>{if(window.confirm('Detach this historical reference from the draft?')){q.historical_reference=null;questTouched(e);render()}},{class:'secondary danger'}))
  return panel
}
function renderQuestEditor(e){
  const blocked=questsBlocked(e)
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'quests-heading'},
    el('div',{class:'panel-title'},el('div',{},el('h2',{id:'quests-heading',tabindex:'-1'},'Walk quests'),el('p',{class:'muted'},e.tour.name)),
      e.data?el('span',{class:'status '+(e.data.draft_editable?'draft':'live')},'v'+e.data.content_version):null),
    e.error?el('p',{id:'quest-error',tabindex:'-1',class:'notice error',role:'alert'},e.error):null,notice(e.message),
    e.busy&&!e.data?notice('Loading quests…'):null)
  if(e.data){
    panel.append(el('p',{class:'muted'},'Each completed quest reveals one stamp piece. Reorder quests to define the artwork sequence. Private photo quests are available; historical-photo quests require licensed reference images.'))
    if(!e.data.draft_editable)panel.append(notice('Read-only: copy this walk to a new draft to edit its quests.'))
    if(!e.data.stops.length)panel.append(notice('Add and save a checkpoint in Walk route before creating quests.'))
    const list=el('div',{class:'quest-list'})
    e.rows.forEach((q,i)=>{
      const prefix='quest-'+i+'-'
      const value=(key,val)=>{q[key]=val;questTouched(e)}
      const field=(key,label,attrs={})=>el('div',{class:'edit-field'},el('label',{for:prefix+key},label),
        el('input',{id:prefix+key,value:q[key],disabled:blocked,...attrs,on:{input:ev=>value(key,ev.target.value)}}))
      const textarea=(key,label,attrs={})=>el('div',{class:'edit-field'},el('label',{for:prefix+key},label),
        el('textarea',{id:prefix+key,disabled:blocked,...attrs,on:{input:ev=>value(key,ev.target.value)}},q[key]))
      const stops=[['','Select checkpoint'],...e.data.stops.map(s=>[s.id,s.order_index+'. '+s.name])]
      if(q.stop_id&&!stops.some(([id])=>id===q.stop_id))stops.push([q.stop_id,'Archived or missing checkpoint — reassign'])
      const select=(key,label,options,onchange=false)=>el('div',{class:'edit-field'},el('label',{for:prefix+key},label),
        el('select',{id:prefix+key,disabled:blocked,on:{change:ev=>{value(key,ev.target.value);if(onchange)render()}}},
          options.map(([v,label])=>el('option',{value:v,selected:q[key]===v},label))))
      list.append(el('fieldset',{class:'quest-card'},
        el('legend',{},'Quest '+(i+1)+' · stamp piece '+(i+1)),
        el('div',{class:'edit-grid'},select('stop_id','Checkpoint '+(i+1),stops),select('kind','Quest type '+(i+1),QUEST_KINDS,true)),
        textarea('prompt','Prompt '+(i+1),{rows:3,maxlength:1000,required:true}),
        textarea('hint','Hint '+(i+1)+' (optional)',{rows:2,maxlength:500}),
        q.kind==='quiz'?el('div',{},textarea('choicesText','Answer options '+(i+1)+' (one per line)',{rows:4,maxlength:1090}),
          field('correctNumber','Correct option number '+(i+1),{type:'number',min:1,max:6,step:1,inputmode:'numeric'})):null,
        q.kind==='historical_photo'?renderHistoricalReference(e,q,prefix,blocked):q.kind==='photo'?el('p',{class:'fine'},'The walker must explicitly confirm a private photo upload. Choose a safe, permitted landmark.'):null,
        el('div',{class:'editor-actions'},button('Move up',()=>moveQuest(e,i,-1),{class:'secondary',disabled:blocked||i===0,'aria-label':'Move quest '+(i+1)+' up'}),
          button('Move down',()=>moveQuest(e,i,1),{class:'secondary',disabled:blocked||i===e.rows.length-1,'aria-label':'Move quest '+(i+1)+' down'}),
          button('Remove',()=>{if(window.confirm('Remove this quest from the draft?')){e.rows.splice(i,1);questTouched(e);render()}},{class:'secondary danger',disabled:blocked,'aria-label':'Remove quest '+(i+1)}))))
    })
    if(!e.rows.length)list.append(el('p',{class:'empty'},'No quests yet. A walk without quests continues to work normally.'))
    panel.append(list,el('div',{class:'editor-actions'},
      button('+ Add quest',()=>{if(questsBlocked(e)||e.rows.length>=100||!e.data.stops.length)return;e.rows.push(questForm({},e.data.stops[0].id));questTouched(e);render();root.querySelector('#quest-'+(e.rows.length-1)+'-prompt')?.focus()},{class:'secondary',disabled:blocked||e.rows.length>=100||!e.data.stops.length}),
      button(e.busy?'Saving…':'Save quests',()=>saveQuests(e),{id:'save-quests',class:'primary',disabled:blocked||!e.dirty})))
  }
  panel.append(button('Back to walk',()=>closeQuests(e),{class:'secondary',disabled:e.busy}))
  return panel
}

function renderPublicationChecklist(d) {
  const issues=d.is_published===false?publicationBlockers(d):(Array.isArray(d.problems)?d.problems:[])
  return issues.length?el('ul',{class:'blockers'},issues.map(p=>el('li',{},p))):notice('No publishing blockers reported by the server.')
}
function renderDetail() {
  const d = state.selected
  if (!d) return null
  const panel = el('section', { class: 'panel detail', 'aria-labelledby': 'detail-heading' }, el('div', { class: 'panel-title' }, el('h2', { id: 'detail-heading', tabindex: '-1' }, d.name ?? 'Walk details'), button('Close details', closeDetail, { class: 'secondary', disabled:state.actionBusy })))
  if (d.loading) { panel.append(notice('Loading walk details…')); return panel }
  if (d.error) { panel.append(notice(d.error, true), button('Retry', () => openTour(d.id), { class: 'secondary' })); return panel }
  panel.append(el('p', { class: 'muted' }, `${d.city ?? '—'} · Version ${d.content_version ?? '—'} · ${statusLabel(d)}`), el('p', { class: 'description' }, d.description || 'No description yet.'), el('h3', {}, 'Publishing checklist'))
  panel.append(el('p',{class:'muted'},[d.coming_soon&&!d.is_published?'Not on sale':formatMoney(d.price_paise),d.duration_min?d.duration_min+' min':null,d.distance_km?d.distance_km+' km':null].filter(Boolean).join(' · ')),el('p',{class:'muted'},(d.recommended_windows||[]).join(' · ')))
  if(d.timing_note)panel.append(el('p',{class:'fine'},d.timing_note))
  panel.append(el('div',{class:'editor-actions catalogue-actions'},button(d.archived_at?'Restore walk':'Remove walk (archive)',()=>catalogueAction(d,d.archived_at?'restore':'archive'),{class:d.archived_at?'secondary':'secondary danger',disabled:state.actionBusy}),!d.draft_editable?button('Create editable draft',()=>catalogueAction(d,'copy'),{class:'secondary',disabled:state.actionBusy}):null))
  panel.append(el('div',{class:'walk-detail-tabs'},d.draft_editable === true && d.is_published === false ? button('Walk details', () => openEditor(d), { class: 'primary',disabled:state.actionBusy }) : el('p', { class: 'fine' }, 'Read-only: live, previously published or previously purchased walks are protected.'), button('Walk route', () => openWalkRoute(d), {class:'secondary stop-entry'}),button('Quests', () => openQuestEditor(d), {class:'secondary stop-entry',disabled:state.actionBusy}),button('Preview', () => openWalkerPreview(d), {class:'secondary stop-entry',disabled:state.actionBusy||Boolean(d.archived_at)}),d.is_published===false&&!d.archived_at?button('Publish walk',()=>openWalkerPreview(d,true),{class:'primary',disabled:state.actionBusy}):null), renderPublicationChecklist(d),el('h3', {}, 'Stops'))
  panel.append(d.stops.length ? table(['Order', 'Stop', 'Audio', 'State'], d.stops.map(s => el('tr', {}, cell(s.order_index), cell(s.name), cell(s.audio_filename ? 'Attached' : 'Missing'), cell(s.archived_at ? 'Archived' : 'Active')))) : el('p', { class: 'empty' }, 'No stops yet.'))
  panel.append(el('h3', {}, 'Saved route'), el('p', { class: 'muted' }, Array.isArray(d.route?.coordinates) ? `${d.route.coordinates.length} recorded points` : 'No stored route.'))
  return panel
}
function renderDashboard() {
  const menu = [['walks', 'Walks'], ['purchases', 'Purchases'], ['audit', 'Audit log']]
  const name = menu.find(([k]) => k === state.section)?.[1] || 'Walks'
  const sidebar = el('aside', { class: 'sidebar' }, el('div', { class: 'brand' }, el('img',{src:'./assets/footnotes-wordmark.png',alt:'Footnotes of Bangalore'}), el('span', {}, 'Admin studio')), el('nav', { 'aria-label': 'Admin navigation' }, menu.map(([k, label]) => button(label, () => { if (!leaveEditor()) return; state.status = 'all'; state.query = ''; loadSection(k, 0) }, { class: 'nav-button', disabled: state.editor?.busy || state.actionBusy, 'aria-current': state.section === k ? 'page' : null }))), el('div', { class: 'account' }, el('p', {}, state.user.full_name || state.user.email || 'Administrator'), button('Sign out', signOut, { class: 'secondary', disabled: state.editor?.busy || state.actionBusy })))
  const main = el('div', { class: 'workspace' }, el('header', { class: 'topline' }, el('div', {}, el('h1', {}, name)), null))
  if(state.notice)main.append(notice(state.notice));
  if (state.editor) { main.append(state.editor.kind === 'walk-route' ? renderWalkRoute(state.editor) : state.editor.kind === 'preview' ? renderWalkerPreview(state.editor) : state.editor.kind === 'photos' ? renderPhotoEditor(state.editor) : state.editor.kind === 'quests' ? renderQuestEditor(state.editor) : renderEditor(state.editor)); return el('div', { class: 'dashboard' }, sidebar, main) }
  const results = el('div', { id: 'results' })
  const showWalkResults = () => { results.replaceChildren(walkTable()); root.querySelector('#result-count').textContent = `${filteredRows().length} of ${state.rows.length} on this page` }
  if (state.section === 'walks' && !state.loading && !state.error) {
    const input = el('input', { id: 'walk-search', type: 'search', placeholder: 'Search this page', value: state.query, 'aria-label': 'Search walks on this page', on: { input: e => { state.query = e.target.value; showWalkResults() } } })
    const filter = el('select', { id: 'walk-status', 'aria-label': 'Filter publication status', on: { change: e => { state.status = e.target.value; showWalkResults() } } }, [['all','All statuses'], ['live','Published'], ['soon','Coming soon'], ['draft','Draft'],['archived','Archived']].map(([v,l]) => el('option', { value:v, selected: state.status === v }, l)))
    main.append(button('+ Add walk', () => openEditor(), { id: 'new-draft', class: 'primary new-draft' }), el('div', { class: 'summary' }, el('div', {}, el('span', {}, 'Walks on page'), el('strong', {}, state.rows.length)), el('div', {}, el('span', {}, 'Published on page'), el('strong', {}, state.rows.filter(r => walkStatus(r)==='live').length)), el('div', {}, el('span', {}, 'Drafts on page'), el('strong', {}, state.rows.filter(r => ['draft','soon'].includes(walkStatus(r))).length))), el('div', { class: 'toolbar' }, input, filter, el('label',{class:'edit-check'},el('input',{type:'checkbox',checked:state.includeArchived,disabled:state.actionBusy,on:{change:e=>{state.includeArchived=e.target.checked;state.status='all';loadSection('walks',0)}}}),'Include archived'), el('span', { id: 'result-count', role: 'status', class: 'muted' }, `${filteredRows().length} of ${state.rows.length} on this page`)))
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

