import { API_BASE } from './config.js'
import { createAdminApi } from './api.js'
import { draftFields, validateDraft, stopFields, validateStop, activeOrder, moveStop, routePoint, validateRoute, routeLength, parseGpx, routeBounds, narrationFiles, narrationPlan, uploadNarrationBatch, MAX_NARRATION_BATCH } from './editor.js'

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
      input('start_point','Starting point',{maxlength:255}),input('price','Price (₹)',{inputmode:'decimal',maxlength:11,disabled:e.busy||e.form.is_free,required:!e.form.is_free}),check('is_free','Free walk'),check('is_featured','Featured in discovery'),check('coming_soon','Show as coming soon (no bookings)'),input('languagesText','Languages (comma separated)',{maxlength:500})),
    e.hoodError ? notice(e.hoodError,true) : null,
    el('div',{class:'edit-field'},el('label',{for:'draft-description'},'Description'),el('textarea',{id:'draft-description',rows:6,maxlength:10000,disabled:e.busy,on:{input:ev=>update('description',ev.target.value)}},e.form.description)),
    el('div',{class:'edit-field'},el('label',{for:'draft-windows'},'Recommended walking windows (one per line)'),el('textarea',{id:'draft-windows',rows:3,maxlength:324,disabled:e.busy,on:{input:ev=>update('windowsText',ev.target.value)}},e.form.windowsText)),
    el('div',{class:'edit-field'},el('label',{for:'draft-timing_note'},'Timing note / venue access'),el('textarea',{id:'draft-timing_note',rows:3,maxlength:500,disabled:e.busy,on:{input:ev=>update('timing_note',ev.target.value)}},e.form.timing_note)),
    e.error ? el('p',{id:'editor-error',tabindex:'-1',role:'alert',class:'notice error'},e.error) : null,
    el('div',{class:'editor-actions'},el('button',{type:'submit',class:'primary',disabled:e.busy||e.uncertain||e.hoodBusy},e.busy?'Saving…':'Save draft'),button('Cancel',closeEditor,{class:'secondary',disabled:e.busy})))
  return el('section',{class:'panel editor-panel','aria-labelledby':'editor-heading'},el('div',{class:'panel-title'},el('h2',{id:'editor-heading',tabindex:'-1'},e.id?'Edit draft details':'New draft'),el('span',{class:'status draft'},e.id?`Draft · v${e.version}`:'Unpublished')),el('p',{class:'muted'},'Save changes before adding stops and audio. Coming-soon listings display these details publicly but cannot be booked. Live content is protected; create a new draft to revise it.'),form)
}
function disposeStopEditor(e) {
  if ((e?.kind === 'stops' || e?.kind === 'preview') && e.audioUrl) { URL.revokeObjectURL(e.audioUrl); e.audioUrl = null }
}
function openStopEditor(tour) {
  if (!state.user || state.editor || state.actionBusy || tour.is_published !== false || tour.draft_editable !== true) return
  state.editor = {kind:'stops',tour,order:activeOrder(tour.stops),mode:'list',dirty:false,busy:false,uncertain:false,error:'',message:'',audioUrl:null,file:null,dragId:null}
  render();root.querySelector('#stop-heading')?.focus()
}
function stopMode(e, mode, stop = null) {
  if (e.busy || e.uncertain || (e.dirty && !window.confirm('Discard unsaved stop changes?'))) return
  disposeStopEditor(e)
  e.bulkRows=[]; e.bulkStatus=[]; e.bulkConfirmed=0; e.bulkFinished=false; e.bulkPreview=null
  e.mode=mode; e.stop=stop; e.form=mode==='form'?stopFields(stop || {}):null; e.file=null; e.error=''; e.message=''; e.dirty=false; e.order=activeOrder(e.tour.stops);render();root.querySelector('#stop-heading')?.focus()
}
function closeStops(e) {
  const id=e.tour.id
  if (!leaveEditor()) return
  // Even an ambiguous response requires fresh server state before further edits.
  openTour(id)
}
function changeOrder(e,from,to) {
  if(e.busy||e.uncertain)return
  e.order=moveStop(e.order,from,to);e.dirty=JSON.stringify(e.order)!==JSON.stringify(activeOrder(e.tour.stops));e.error='';e.message='';render()
}
async function saveStopMutation(e,operation,message) {
  if(state.editor!==e||e.busy||e.uncertain||e.tour.draft_editable!==true)return
  e.busy=true;e.error='';e.message='';render()
  let wrote=false
  try {
    await operation(e.tour.id,e.tour.content_version);wrote=true
    if(state.editor!==e||!state.user)return
    const latest=await api.tour(e.tour.id)
    if(state.editor!==e||!state.user)return
    if(!Number.isSafeInteger(latest.content_version)||latest.content_version<=e.tour.content_version)throw Error('Could not confirm the new version.')
    state.selected=latest;state.rows=state.rows.map(row=>row.id===latest.id?{...row,...latest}:row)
    disposeStopEditor(e);e.tour=latest;e.order=activeOrder(latest.stops);e.mode='list';e.stop=null;e.form=null;e.file=null;e.dirty=false;e.message=message
    if(latest.draft_editable!==true||latest.is_published!==false)e.uncertain=true
  } catch(error) {
    if(state.editor!==e)return
    if(wrote||error.status===409||error.status===0||error.status>=500||error.status===undefined){e.uncertain=true;e.error=error.message+' Close and reopen the walk to inspect the current server state before retrying.'}
    else e.error=error.message
  } finally {if(state.editor===e){e.busy=false;render();if(e.error)root.querySelector('#stop-error')?.focus();else root.querySelector('#stop-heading')?.focus()}}
}
function saveStopForm(e) {
  let body
  try{body=validateStop(e.form)}catch(error){e.error=error.message;render();root.querySelector('#stop-error')?.focus();return}
  const sid=e.stop?.id
  saveStopMutation(e,(tid,v)=>sid?api.updateStop(tid,sid,v,body):api.createStop(tid,v,body),sid?'Stop updated.':'Stop added.')
}
async function loadStopAudio(e) {
  if(e.busy||e.uncertain||!e.stop?.audio_filename)return
  e.busy=true;e.error='';disposeStopEditor(e);render()
  try {
    const blob=await api.previewAudio(e.tour.id,e.stop.id)
    if(state.editor===e&&state.user)e.audioUrl=URL.createObjectURL(blob)
  }catch(error){if(state.editor===e)e.error=error.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
function chooseNarrationFiles(e, files) {
  if(e.busy||e.uncertain)return
  if(e.dirty && !window.confirm('Replace the current file selections? Unsaved assignments will be cleared.')) {render();return}
  disposeStopEditor(e);e.bulkPreview=null
  e.bulkRows=[];e.bulkStatus=[];e.bulkConfirmed=0;e.bulkFinished=false;e.error='';e.message='';e.dirty=false
  try{
    e.bulkRows=narrationFiles(files,activeOrder(e.tour.stops).length)
    e.bulkStatus=e.bulkRows.map(()=> 'pending')
    e.dirty=true
  }catch(error){e.error=error.message}
  render();root.querySelector('#bulk-files')?.focus()
}
function previewNarrationFile(e,i) {
  if(e.busy||e.uncertain)return
  disposeStopEditor(e)
  e.bulkPreview=i;e.audioUrl=URL.createObjectURL(e.bulkRows[i].file);render()
  root.querySelector('#bulk-local-audio')?.focus()
}
async function saveNarrationBatch(e) {
  if(state.editor!==e||e.busy||e.uncertain||e.bulkFinished)return
  let plan
  try{plan=narrationPlan(e.tour,e.bulkRows)}catch(error){e.error=error.message;render();return}
  const replacements=plan.filter(row=>row.replace).length
  if(!window.confirm('Upload '+plan.length+' narration'+(plan.length===1?'':'s')+' to the selected stops? '+(replacements?'This replaces '+replacements+' existing attachment'+(replacements===1?'':'s')+'. Previous files are retained by the server. ':'')+'The walk will remain unpublished.'))return
  disposeStopEditor(e);e.bulkPreview=null;e.busy=true;e.error='';e.message='';render()
  const current=()=>state.editor===e&&Boolean(state.user)&&api.isSignedIn()
  try {
    const result=await uploadNarrationBatch(e.tour,e.bulkRows,{upload:api.uploadAudio,refresh:api.tour,isCurrent:current,onUpdate:({index,status,confirmed,tour})=>{
      if(!current())return
      e.bulkStatus[index]=status;e.bulkConfirmed=confirmed;e.tour=tour;e.order=activeOrder(tour.stops)
      state.selected=tour;state.rows=state.rows.map(row=>row.id===tour.id?{...row,...tour}:row)
      render()
    }})
    if(!current())return
    e.bulkFinished=true;e.dirty=false;e.message=result.confirmed+' of '+plan.length+' narrations attached. Review the audio before publishing.'
  }catch(error){
    if(!current())return
    e.uncertain=true
    e.error=(error.confirmed??e.bulkConfirmed)+' of '+plan.length+' narrations confirmed. '+error.message+' Close and reopen the walk to check which files were saved before retrying. Do not upload the entire batch again.'
  }finally{
    if(current()){e.busy=false;render();(root.querySelector('#stop-error')||root.querySelector('#stop-heading'))?.focus()}
  }
}
function renderNarrationBatch(e,blocked) {
  const rows=e.bulkRows||[], stops=e.tour.stops.filter(s=>!s.archived_at).sort((a,b)=>a.order_index-b.order_index)
  let valid=false, hint=''
  if(rows.length&&!e.bulkFinished&&!e.uncertain){
    try{narrationPlan(e.tour,rows);valid=true}catch(error){hint=error.message}
  }
  const formBlocked=blocked||e.bulkFinished
  const list=el('ol',{class:'narration-batch-list','aria-label':'Narration file assignments'})
  for(const [i,row] of rows.entries()){
    const status=e.bulkStatus[i]||'pending'
    const stop=stops.find(s=>s.id===row.stopId)
    const selected=el('select',{id:'bulk-stop-'+i,disabled:formBlocked,on:{change:ev=>{
      row.stopId=ev.target.value;e.dirty=true;e.error='';render();root.querySelector('#bulk-stop-'+i)?.focus()
    }}},el('option',{value:'',selected:!row.stopId},'Choose a stop'),stops.map((s,j)=>el('option',{value:s.id,selected:row.stopId===s.id},(j+1)+'. '+s.name+(s.audio_filename?' · audio attached':''))))
    const labels={pending:'Not uploaded',uploading:'Uploading…',saved:'Attached',unconfirmed:'Check server state'}
    list.append(el('li',{class:'narration-batch-row'},el('div',{class:'batch-file'},el('strong',{},row.file.name),el('p',{class:'fine'},(row.file.size/(1024*1024)).toFixed(2)+' MB'),button('Preview file',()=>previewNarrationFile(e,i),{class:'secondary','aria-label':'Preview file '+row.file.name,disabled:blocked||e.bulkFinished})),
      el('div',{class:'edit-field'},el('label',{for:'bulk-stop-'+i},'Stop for '+row.file.name),selected,
        status==='pending'&&stop?.audio_filename?el('p',{class:'fine'},'Existing narration will be replaced.'):null),
      el('span',{class:'batch-state '+status},labels[status])))
  }
  const count=rows.length
  return el('div',{class:'narration-batch'},
    el('p',{class:'muted'},'Choose up to '+Math.min(MAX_NARRATION_BATCH,stops.length)+' MP3 files (25 MB each). Match every recording to its actual stop. Filenames and file order are not used to infer assignments.'),
    el('div',{class:'edit-field'},el('label',{for:'bulk-files'},'Select MP3 narrations'),el('input',{id:'bulk-files',type:'file',multiple:true,accept:'.mp3,audio/mpeg',disabled:formBlocked,on:{change:ev=>chooseNarrationFiles(e,ev.target.files)}})),
    count?list:null,
    e.audioUrl&&e.bulkPreview!==null?el('div',{class:'batch-preview'},el('p',{class:'fine'},'Local preview: '+rows[e.bulkPreview]?.file.name),el('audio',{id:'bulk-local-audio',tabindex:'0',controls:true,preload:'metadata',src:e.audioUrl,'aria-label':'Selected narration preview',class:'stop-audio'})):null,
    count?el('div',{class:'batch-progress'},el('label',{for:'bulk-progress'},e.bulkConfirmed+' of '+count+' confirmed'),el('progress',{id:'bulk-progress',value:e.bulkConfirmed,max:count}),el('p',{class:'fine'},hint||'Uploads are saved individually. A failure pauses the batch; previously confirmed attachments remain saved.')):null,
    el('div',{class:'editor-actions'},button(e.busy?'Uploading narrations…':'Upload matched narrations',()=>saveNarrationBatch(e),{class:'primary',disabled:formBlocked||!valid}),button('Back to stops',()=>stopMode(e,'list'),{class:'secondary',disabled:blocked})))
}
function renderStopEditor(e) {
  const blocked=e.busy||e.uncertain||e.tour.draft_editable!==true
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'stop-heading'},el('div',{class:'panel-title'},el('h2',{id:'stop-heading',tabindex:'-1'},e.mode==='form'?(e.stop?'Edit stop':'Add stop'):e.mode==='audio'?'Stop audio':e.mode==='bulk'?'Upload narrations':'Manage draft stops'),el('span',{class:'status draft'},`Draft · v${e.tour.content_version}`)),el('p',{class:'muted'},e.tour.name+' · Changes stay unpublished. Archive instead of deleting.'))
  if(e.error)panel.append(el('p',{id:'stop-error',tabindex:'-1',role:'alert',class:'notice error'},e.error))
  if(e.message)panel.append(notice(e.message))
  if(e.uncertain)panel.append(notice('Editing paused until you reload this walk.'))
  if(e.mode==='form'){
    const field=(key,label,attrs={})=>el('div',{class:'edit-field'},el('label',{for:'stop-'+key},label),el('input',{id:'stop-'+key,value:e.form[key],disabled:blocked,...attrs,on:{input:ev=>{e.form[key]=ev.target.value;e.dirty=true}}}))
    panel.append(el('form',{class:'draft-form',on:{submit:ev=>{ev.preventDefault();if(!blocked)saveStopForm(e)}}},el('div',{class:'edit-grid'},field('name','Stop name',{required:true,maxlength:255}),field('trigger_radius_m','Trigger radius (m)',{required:true,inputmode:'numeric'}),field('lat','Latitude',{required:true,inputmode:'decimal'}),field('lng','Longitude',{required:true,inputmode:'decimal'}),field('blurb','Short blurb',{maxlength:255})),el('div',{class:'edit-field'},el('label',{for:'stop-narrative'},'Narration text'),el('textarea',{id:'stop-narrative',rows:5,maxlength:20000,disabled:blocked,on:{input:ev=>{e.form.narrative_text=ev.target.value;e.dirty=true}}},e.form.narrative_text)),el('div',{class:'editor-actions'},el('button',{class:'primary',type:'submit',disabled:blocked},e.busy?'Saving…':'Save stop'),button('Back to stops',()=>stopMode(e,'list'),{class:'secondary',disabled:blocked}))))
  }else if(e.mode==='audio'){
    panel.append(el('h3',{},e.stop.name),el('p',{class:'muted'},e.stop.audio_filename?'A narration is attached.':'No narration attached.'))
    if(e.stop.audio_filename)panel.append(button(e.busy?'Working…':'Load audio preview',()=>loadStopAudio(e),{class:'secondary',disabled:blocked}))
    if(e.audioUrl)panel.append(el('audio',{controls:true,preload:'metadata',src:e.audioUrl,'aria-label':'Narration audio',class:'stop-audio'}))
    const fileInput=el('input',{id:'stop-audio-file',type:'file',accept:'.mp3,audio/mpeg',disabled:blocked,on:{change:ev=>{e.file=ev.target.files[0]||null;e.dirty=Boolean(e.file);e.error='';render()}}})
    panel.append(el('div',{class:'edit-field'},el('label',{for:'stop-audio-file'},'MP3 narration (max 25 MB)'),fileInput,el('p',{class:'fine'},e.file?`${e.file.name} · ${e.file.size} bytes`:'Select the narration to upload.')),
      el('div',{class:'editor-actions'},button(e.busy?'Working…':'Upload narration',()=>{
        if(!e.file||blocked)return
        if(!/\.mp3$/i.test(e.file.name)||!e.file.size||e.file.size>25*1024*1024){e.error='Choose a nonempty MP3 file no larger than 25 MB.';render();return}
        if(e.stop.audio_filename&&!window.confirm('Replace the attached narration? The previous file is retained by the server.'))return
        const file=e.file;const sid=e.stop.id;saveStopMutation(e,(tid,v)=>api.uploadAudio(tid,sid,v,file),'Narration uploaded.')
      },{class:'primary',disabled:blocked||!e.file}),button('Back to stops',()=>stopMode(e,'list'),{class:'secondary',disabled:blocked})))
  }else if(e.mode==='bulk'){
    panel.append(renderNarrationBatch(e,blocked))
  }else{
    const byId=new Map(e.tour.stops.map(s=>[s.id,s]))
    const list=el('ol',{class:'stop-list','aria-label':'Active stop order'})
    for(const [i,id] of e.order.entries()){
      const s=byId.get(id);if(!s)continue
      const controls=el('div',{class:'stop-actions'},button('↑',()=>changeOrder(e,i,i-1),{class:'secondary','aria-label':`Move ${s.name} up`,disabled:blocked||i===0}),button('↓',()=>changeOrder(e,i,i+1),{class:'secondary','aria-label':`Move ${s.name} down`,disabled:blocked||i===e.order.length-1}),button('Edit',()=>stopMode(e,'form',s),{class:'secondary','aria-label':`Edit ${s.name}`,disabled:blocked||e.dirty}),button('Audio',()=>stopMode(e,'audio',s),{class:'secondary','aria-label':`Audio for ${s.name}`,disabled:blocked||e.dirty}),button('Archive',()=>{if(window.confirm(`Archive ${s.name}?`))saveStopMutation(e,(tid,v)=>api.setArchived(tid,s.id,v,true),'Stop archived.')},{class:'secondary','aria-label':`Archive ${s.name}`,disabled:blocked||e.dirty}))
      const handle=el('span',{class:'drag-handle',draggable:!blocked?'true':'false',title:'Drag to reorder',on:{dragstart:ev=>{if(blocked){ev.preventDefault();return}e.dragId=id;ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',id)},dragend:()=>{e.dragId=null}}},'⋮⋮')
      list.append(el('li',{class:'stop-row',on:{dragover:ev=>{if(!blocked&&e.dragId){ev.preventDefault();ev.dataTransfer.dropEffect='move'}},drop:ev=>{ev.preventDefault();const from=e.order.indexOf(e.dragId);e.dragId=null;if(!blocked&&from>=0)changeOrder(e,from,i)}}},el('div',{class:'stop-name'},handle,el('span',{},String(i+1).padStart(2,'0')),el('div',{},el('strong',{},s.name),el('p',{class:'fine'},s.audio_filename?'Audio attached':'Audio missing'))),controls))
    }
    panel.append(el('h3',{},'Active stops'),el('p',{class:'fine'},e.tour.stops.filter(s=>!s.archived_at&&s.audio_filename).length+' of '+e.order.length+' active stops have audio.'),e.order.length?list:el('p',{class:'empty'},'No active stops.'),el('p',{class:'fine'},'Drag handles or use the up/down buttons, then save the order.'),el('div',{class:'editor-actions'},button('Add stop',()=>stopMode(e,'form'),{class:'primary',disabled:blocked||e.dirty||e.order.length>=200}),button('Upload multiple MP3s',()=>stopMode(e,'bulk'),{class:'secondary',disabled:blocked||e.dirty||!e.order.length}),button('Save order',()=>saveStopMutation(e,(tid,v)=>api.reorderStops(tid,v,e.order),'Stop order saved.'),{class:'secondary',disabled:blocked||!e.dirty}),button('Reset order',()=>{e.order=activeOrder(e.tour.stops);e.dirty=false;render()},{class:'secondary',disabled:blocked||!e.dirty})),el('h3',{},'Archived stops'))
    const archived=e.tour.stops.filter(s=>s.archived_at)
    panel.append(archived.length?el('ul',{class:'stop-list'},archived.map(s=>el('li',{class:'stop-row'},el('strong',{},s.name),button('Restore',()=>{if(window.confirm(`Restore ${s.name} at the end of the walk?`))saveStopMutation(e,(tid,v)=>api.setArchived(tid,s.id,v,false),'Stop restored.')},{class:'secondary','aria-label':`Restore ${s.name}`,disabled:blocked||e.dirty||e.order.length>=200})))):el('p',{class:'empty'},'No archived stops.'))
  }
  panel.append(el('div',{class:'editor-actions stop-close'},button('Close stop manager',()=>closeStops(e),{class:'secondary',disabled:e.busy})))
  return panel
}
// Route canvas deliberately uses no third-party basemap or network requests.
function routeStopPoints(tour) { return tour.stops.filter(s=>!s.archived_at&&Number.isFinite(s.lng)&&Number.isFinite(s.lat)).sort((a,b)=>a.order_index-b.order_index).map(s=>[s.lng,s.lat]) }
function openRouteEditor(tour) {
  if(!state.user||state.editor||state.actionBusy||tour.is_published!==false||tour.draft_editable!==true)return
  let points=[],error=''
  try{if(tour.route)points=validateRoute(tour.route.coordinates).coordinates}catch(ex){error='Stored route is invalid. Import a new continuous route before saving.'}
  state.editor={kind:'route',tour,points,selected:-1,coord:{lng:'',lat:''},bounds:routeBounds([...points,...routeStopPoints(tour)]),dirty:false,busy:false,uncertain:false,error,message:''}
  render();root.querySelector('#route-heading')?.focus()
}
function routeSelect(e,i) {e.selected=i;e.coord=i<0?{lng:'',lat:''}:{lng:String(e.points[i][0]),lat:String(e.points[i][1])}}
function routeChange(e,points,selected=-1,fit=false) {
  if(e.busy||e.uncertain)return
  e.points=points;e.dirty=true;e.error='';e.message='';routeSelect(e,selected)
  if(fit)e.bounds=routeBounds([...points,...routeStopPoints(e.tour)])
  render()
}
function routeFail(e,error){e.error=error.message;render();root.querySelector('#route-error')?.focus()}
async function importRoute(e,file) {
  if(!file||e.busy||e.uncertain)return
  if(!/\.gpx$/i.test(file.name)||file.size>5*1024*1024){routeFail(e,Error('Select a GPX file up to 5 MB.'));return}
  e.busy=true;e.error='';render()
  try{
    const points=parseGpx(await file.text())
    if(state.editor!==e)return
    if(e.points.length&&!window.confirm('Replace the route points with this GPX track?'))return
    e.points=points;e.bounds=routeBounds([...points,...routeStopPoints(e.tour)]);e.dirty=true;routeSelect(e,-1);e.message='GPX imported locally. Save to store the route.'
  }catch(ex){if(state.editor===e)e.error=ex.message}
  finally{if(state.editor===e){e.busy=false;render()}}
}
async function saveRoute(e) {
  if(state.editor!==e||e.busy||e.uncertain||!e.dirty)return
  let body
  try{body=validateRoute(e.points)}catch(ex){routeFail(e,ex);return}
  e.busy=true;e.error='';e.message='';render()
  try{
    const latest=await api.updateRoute(e.tour.id,e.tour.content_version,body)
    if(state.editor!==e||!state.user)return
    if(latest.draft_editable!==true||!Array.isArray(latest.stops)||!Array.isArray(latest.problems))throw Error('Saved route state is incomplete.')
    e.tour=latest;e.points=latest.route.coordinates;e.dirty=false;e.message='Route saved.';state.selected=latest;state.rows=state.rows.map(r=>r.id===latest.id?{...r,...latest}:r)
  }catch(ex){if(state.editor!==e)return;e.error=ex.message;if(ex.status===409||!ex.status||ex.status>=500){e.uncertain=true;e.error+=' Close and reopen the walk to inspect the latest server state.'}}
  finally{if(state.editor===e){e.busy=false;render();root.querySelector(e.error?'#route-error':'#route-heading')?.focus()}}
}
function routeCanvas(e,blocked) {
  const ns='http://www.w3.org/2000/svg',w=800,h=450,b=e.bounds
  const svg=(tag,attrs={})=>{const node=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))node.setAttribute(k,String(v));return node}
  const project=([lng,lat])=>[(lng-b.left)/b.x*w,(1-(lat-b.bottom)/b.y)*h]
  const canvas=svg('svg',{viewBox:'0 0 800 450',class:'route-canvas','aria-label':'Route coordinate canvas',role:'img'})
  const rect=svg('rect',{width:w,height:h,fill:'#F5F2ED'});canvas.append(rect)
  for(let i=1;i<8;i++)canvas.append(svg('line',{x1:i*w/8,x2:i*w/8,y1:0,y2:h,stroke:'#ded5c7','pointer-events':'none'}))
  for(let i=1;i<5;i++)canvas.append(svg('line',{x1:0,x2:w,y1:i*h/5,y2:i*h/5,stroke:'#ded5c7','pointer-events':'none'}))
  const line=svg('polyline',{fill:'none',stroke:'#8B4A2C','stroke-width':3,'stroke-linejoin':'round','pointer-events':'none',points:e.points.map(p=>project(p).join(',')).join(' ')});canvas.append(line)
  for(const [i,p] of routeStopPoints(e.tour).entries()){const [x,y]=project(p);const marker=svg('rect',{x:x-5,y:y-5,width:10,height:10,fill:'#6F5A3E','pointer-events':'none'});const label=svg('text',{x:x+9,y:y-8,fill:'#2E2520','font-size':12,'pointer-events':'none'});label.textContent='Stop '+(i+1);canvas.append(marker,label)}
  const handles=e.points.map((p,i)=>{const [x,y]=project(p);const c=svg('circle',{cx:x,cy:y,r:i===e.selected?7:5,fill:i===e.selected?'#8B4A2C':'#F5F2ED',stroke:'#8B4A2C','stroke-width':2,'data-route-point':i});canvas.append(c);return c})
  const locate=ev=>{const matrix=canvas.getScreenCTM();if(!matrix)return null;const p=new DOMPoint(ev.clientX,ev.clientY).matrixTransform(matrix.inverse());return routePoint(b.left+Math.max(0,Math.min(w,p.x))/w*b.x,b.bottom+(1-Math.max(0,Math.min(h,p.y))/h)*b.y)}
  let drag=null
  if(!blocked){
    canvas.addEventListener('pointerdown',ev=>{if(ev.button!==0)return;const index=ev.target.getAttribute('data-route-point');drag={id:ev.pointerId,index:index===null?-1:Number(index),x:ev.clientX,y:ev.clientY};canvas.setPointerCapture(ev.pointerId);ev.preventDefault()})
    canvas.addEventListener('pointermove',ev=>{if(!drag||drag.id!==ev.pointerId||drag.index<0)return;const p=locate(ev);if(!p)return;const [x,y]=project(p);handles[drag.index].setAttribute('cx',x);handles[drag.index].setAttribute('cy',y);line.setAttribute('points',e.points.map((v,i)=>project(i===drag.index?p:v).join(',')).join(' '))})
    canvas.addEventListener('pointercancel',()=>{drag=null;render()})
    canvas.addEventListener('pointerup',ev=>{
      if(!drag||drag.id!==ev.pointerId)return;const d=drag;drag=null;const p=locate(ev);if(!p)return
      const moved=Math.hypot(ev.clientX-d.x,ev.clientY-d.y)>3
      if(d.index>=0&&!moved){routeSelect(e,d.index);render();return}
      if(d.index<0&&moved){render();return}
      if(d.index<0&&e.points.length>=5000){routeFail(e,Error('A route may have at most 5000 points.'));return}
      const next=e.points.map(v=>[...v]);if(d.index>=0)next[d.index]=p;else next.push(p)
      routeChange(e,next,d.index>=0?d.index:next.length-1)
    })
  }
  return canvas
}
function renderRouteEditor(e){
  const blocked=e.busy||e.uncertain,selected=e.selected
  const field=(key,label)=>el('div',{class:'edit-field'},el('label',{for:'route-'+key},label),el('input',{id:'route-'+key,value:e.coord[key],inputmode:'decimal',disabled:blocked,on:{input:ev=>{e.coord[key]=ev.target.value;e.dirty=true}}}))
  const manual=replace=>{try{const p=routePoint(e.coord.lng,e.coord.lat);const points=e.points.map(x=>[...x]);if(replace&&selected>=0)points[selected]=p;else{if(points.length>=5000)throw Error('A route may have at most 5000 points.');points.push(p)}routeChange(e,points,replace?selected:points.length-1,true)}catch(ex){routeFail(e,ex)}}
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'route-heading'},el('div',{class:'panel-title'},el('h2',{id:'route-heading',tabindex:'-1'},'Edit draft route'),el('span',{class:'status draft'},'Draft · v'+e.tour.content_version)),el('p',{class:'muted'},e.tour.name+' · Coordinate canvas, not a street map. Verify against the actual walked path before publication.'))
  if(e.error)panel.append(el('p',{id:'route-error',role:'alert',tabindex:'-1',class:'notice error'},e.error))
  if(e.message)panel.append(notice(e.message))
  panel.append(el('p',{class:'fine'},'Click to add a point; drag a circle to move it. Squares indicate active stops. Use coordinate fields for precise or keyboard editing.'),routeCanvas(e,blocked),el('p',{class:'muted'},e.points.length+' route points · '+routeLength(e.points).toFixed(2)+' km (approximate)'),
    el('div',{class:'editor-actions'},button('Fit route and stops',()=>{e.bounds=routeBounds([...e.points,...routeStopPoints(e.tour)]);render()},{class:'secondary',disabled:blocked}),button('Connect active stops',()=>{const points=routeStopPoints(e.tour);if(points.length<2){routeFail(e,Error('Add at least two active stops first.'));return}if(e.points.length&&!window.confirm('Replace route with straight lines between active stops?'))return;routeChange(e,points,-1,true)},{class:'secondary',disabled:blocked}),button('Remove last point',()=>routeChange(e,e.points.slice(0,-1),-1),{class:'secondary',disabled:blocked||!e.points.length})),
    el('div',{class:'edit-field'},el('label',{for:'route-gpx'},'Import GPX (max 5 MB)'),el('input',{id:'route-gpx',type:'file',accept:'.gpx,application/gpx+xml',disabled:blocked,on:{change:ev=>importRoute(e,ev.target.files[0])}})),
    el('div',{class:'edit-field'},el('label',{for:'route-select'},'Route point'),el('select',{id:'route-select',disabled:blocked,on:{change:ev=>{routeSelect(e,Number(ev.target.value));render()}}},el('option',{value:-1,selected:selected<0},'New point'),e.points.map((p,i)=>el('option',{value:i,selected:i===selected},'Point '+(i+1)+' · '+p[1]+', '+p[0])))),
    el('div',{class:'edit-grid'},field('lat','Route latitude'),field('lng','Route longitude')),
    el('div',{class:'editor-actions'},button('Add coordinate',()=>manual(false),{class:'secondary',disabled:blocked}),button('Update selected point',()=>manual(true),{class:'secondary',disabled:blocked||selected<0}),button('Remove selected point',()=>routeChange(e,e.points.filter((_,i)=>i!==selected),-1),{class:'secondary',disabled:blocked||selected<0})),
    el('div',{class:'editor-actions'},button(e.busy?'Working…':'Save route',()=>saveRoute(e),{class:'primary',disabled:blocked||!e.dirty||e.points.length<2}),button('Close route editor',()=>{const id=e.tour.id;if(leaveEditor())openTour(id)},{class:'secondary',disabled:e.busy})))
  return panel
}
// A content rehearsal, not a real purchased walk or GPS session.
function openWalkerPreview(tour){
  if(!state.user||state.editor||state.actionBusy||tour.archived_at||!Array.isArray(tour.stops))return
  state.editor={kind:'preview',tour,step:-1,busy:false,dirty:false,uncertain:false,ack:false,error:'',message:'',audioUrl:null}
  render();root.querySelector('#preview-heading')?.focus()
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
  if(publish&&(e.tour.draft_editable!==true||e.tour.is_published!==false||e.tour.problems.length))return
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
  const panel=el('section',{class:'panel editor-panel','aria-labelledby':'preview-heading'},el('div',{class:'panel-title'},el('h2',{id:'preview-heading',tabindex:'-1'},'Walker preview'),el('span',{class:'status '+(d.is_published?'live':'draft')},(d.is_published?'Live':'Draft')+' · v'+d.content_version)),el('p',{class:'muted'},'Content rehearsal only. No booking, charge, GPS event or walk session is created. This is not the exact walker app layout.'))
  if(e.error)panel.append(el('p',{id:'preview-error',role:'alert',tabindex:'-1',class:'notice error'},e.error))
  if(e.message)panel.append(notice(e.message))
  const content=el('article',{class:'walker-rehearsal',id:'preview-content',tabindex:'-1'})
  if(e.step<0){
    content.append(el('p',{class:'eyebrow'},'Catalogue preview'),el('h3',{},d.name),el('p',{class:'muted'},[d.city,d.theme,d.difficulty].filter(Boolean).join(' · ')),el('p',{class:'description'},d.description||'No description yet.'),el('p',{},[d.is_free?'Free walk':formatMoney(d.price_paise),d.duration_min?d.duration_min+' min':null,d.distance_km?d.distance_km+' km':null,stops.length+' stops'].filter(Boolean).join(' · ')),el('p',{class:'fine'},d.start_point?'Starts at '+d.start_point:'Starting point not specified'),el('h4',{},'Stops visible to walkers'),el('ol',{},stops.map(x=>el('li',{},el('strong',{},x.name),x.blurb?el('p',{},x.blurb):null))),button('Rehearse first stop',()=>previewStep(e,0),{class:'primary',disabled:e.busy||!stops.length}))
  }else if(s){
    content.append(el('p',{class:'eyebrow'},'Simulated arrival · '+(e.step+1)+' of '+stops.length),el('h3',{},s.name),el('p',{class:'description'},s.narrative_text||'No narration text.'),el('p',{class:'fine'},'Location: '+s.lat+', '+s.lng+' · trigger '+s.trigger_radius_m+' m'),button(e.busy?'Working…':'Load rehearsal audio',()=>previewNarration(e,s),{class:'secondary',disabled:e.busy||!s.audio_filename}))
    if(e.audioUrl)content.append(el('audio',{src:e.audioUrl,controls:true,preload:'metadata','aria-label':'Rehearsal narration',class:'stop-audio'}))
    content.append(el('div',{class:'editor-actions'},button('Previous stop',()=>previewStep(e,e.step-1),{class:'secondary',disabled:e.busy}),button(e.step===stops.length-1?'Finish rehearsal':'Next stop',()=>previewStep(e,e.step+1),{class:'primary',disabled:e.busy})))
  }else content.append(el('h3',{},'Rehearsal complete'),el('p',{},'No walker progress or licence was consumed.'),button('Return to catalogue preview',()=>previewStep(e,-1),{class:'secondary'}))
  panel.append(content,el('h3',{},'Publication readiness'),d.problems.length?el('ul',{class:'blockers'},d.problems.map(p=>el('li',{},p))):notice('No publishing blockers reported by the server.'),el('p',{class:'fine'},Array.isArray(d.route?.coordinates)?d.route.coordinates.length+' stored route points. Confirm the actual walked path before publishing.':'No recorded route. Verify navigation before publishing.'))
  const canPublish=!d.archived_at&&d.draft_editable===true&&d.is_published===false&&!d.problems.length,canWithdraw=!d.archived_at&&d.is_published===true
  if(canPublish||canWithdraw){
    const action=canPublish?'Publish walk':'Withdraw walk'
    const submit=button(action,()=>changePublication(e,canPublish),{class:'primary',disabled:blocked||!e.ack})
    panel.append(el('p',{class:'fine'},canPublish?'Before publishing, verify the real route, stop locations, narration, timings and price. The walk will become publicly bookable; live content is then protected.':'Withdrawal hides the walk and prevents new downloads. The server rejects withdrawal if any purchase or session exists. Republishing is deferred until version safety is implemented.'),el('label',{class:'edit-check'},el('input',{type:'checkbox',checked:e.ack,disabled:blocked,on:{change:ev=>{e.ack=ev.target.checked;submit.disabled=blocked||!e.ack}}}),canPublish?'I reviewed this version and intend to publish it.':'I intend to withdraw this walk.'),submit)
  }else panel.append(el('p',{class:'fine'},d.is_published?'Live content is protected.':'Publishing is unavailable until blockers are resolved, or this historical walk is supported by versioned publishing.'))
  panel.append(el('div',{class:'editor-actions'},button('Close preview',()=>{const id=d.id;if(leaveEditor())openTour(id)},{class:'secondary',disabled:e.busy})))
  return panel
}
const walkStatus = r => r.archived_at ? 'archived' : r.is_published ? 'live' : r.coming_soon ? 'soon' : 'draft'
const statusLabel = r => ({archived:'Archived',live:'Live',soon:'Coming soon',draft:'Draft'})[walkStatus(r)]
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
function walkTable() {
  const rows = filteredRows()
  return rows.length ? table(['Walk', 'Status', 'Stops', 'Version', 'Price'], rows.map(r => el('tr', {}, cell(button(r.name ?? 'Untitled', () => openTour(r.id), { class: 'text-button', 'data-tour': r.id })), cell(el('span', { class: `status ${walkStatus(r)}` }, statusLabel(r))), cell(r.stop_count), cell(r.content_version), cell(r.coming_soon&&!r.is_published?'Not on sale':formatMoney(r.price_paise))))) : el('p', { class: 'empty' }, 'No walks match this page. Change filters or go to another page.')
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
  panel.append(d.problems.length ? el('ul', { class: 'blockers' }, d.problems.map(p => el('li', {}, p))) : notice('No publishing blockers reported by the server.'))
  panel.append(d.draft_editable === true && d.is_published === false ? button('Edit draft details', () => openEditor(d), { class: 'primary',disabled:state.actionBusy }) : el('p', { class: 'fine' }, 'Read-only: live, previously published or previously purchased walks are protected.'), el('h3', {}, 'Stops'))
  if (d.draft_editable === true && d.is_published === false) panel.append(button('Manage draft stops', () => openStopEditor(d), {class:'secondary stop-entry'}), button('Edit draft route', () => openRouteEditor(d), {class:'secondary stop-entry'}))
  panel.append(d.stops.length ? table(['Order', 'Stop', 'Audio', 'State'], d.stops.map(s => el('tr', {}, cell(s.order_index), cell(s.name), cell(s.audio_filename ? 'Attached' : 'Missing'), cell(s.archived_at ? 'Archived' : 'Active')))) : el('p', { class: 'empty' }, 'No stops yet.'))
  panel.append(button('Preview and publication', () => openWalkerPreview(d), {class:'secondary stop-entry',disabled:state.actionBusy||Boolean(d.archived_at)}))
  panel.append(el('h3', {}, 'Saved route'), el('p', { class: 'muted' }, Array.isArray(d.route?.coordinates) ? `${d.route.coordinates.length} recorded points` : 'No stored route.'))
  return panel
}
function renderDashboard() {
  const menu = [['walks', 'Walks'], ['purchases', 'Purchases'], ['audit', 'Audit log']]
  const name = menu.find(([k]) => k === state.section)?.[1] || 'Walks'
  const sidebar = el('aside', { class: 'sidebar' }, el('div', { class: 'brand' }, el('img',{src:'./assets/footnotes-wordmark.png',alt:'Footnotes of Bangalore'}), el('span', {}, 'Admin studio')), el('nav', { 'aria-label': 'Admin navigation' }, menu.map(([k, label]) => button(label, () => { if (!leaveEditor()) return; state.status = 'all'; state.query = ''; loadSection(k, 0) }, { class: 'nav-button', disabled: state.editor?.busy || state.actionBusy, 'aria-current': state.section === k ? 'page' : null }))), el('div', { class: 'account' }, el('p', {}, state.user.full_name || state.user.email || 'Administrator'), button('Sign out', signOut, { class: 'secondary', disabled: state.editor?.busy || state.actionBusy })))
  const main = el('div', { class: 'workspace' }, el('header', { class: 'topline' }, el('div', {}, el('p', { class: 'eyebrow' }, 'Content operations'), el('h1', {}, name)), null))
  if(state.notice)main.append(notice(state.notice));
  if (state.editor) { main.append(state.editor.kind === 'stops' ? renderStopEditor(state.editor) : state.editor.kind === 'route' ? renderRouteEditor(state.editor) : state.editor.kind === 'preview' ? renderWalkerPreview(state.editor) : renderEditor(state.editor)); return el('div', { class: 'dashboard' }, sidebar, main) }
  const results = el('div', { id: 'results' })
  const showWalkResults = () => { results.replaceChildren(walkTable()); root.querySelector('#result-count').textContent = `${filteredRows().length} of ${state.rows.length} on this page` }
  if (state.section === 'walks' && !state.loading && !state.error) {
    const input = el('input', { id: 'walk-search', type: 'search', placeholder: 'Search this page', value: state.query, 'aria-label': 'Search walks on this page', on: { input: e => { state.query = e.target.value; showWalkResults() } } })
    const filter = el('select', { id: 'walk-status', 'aria-label': 'Filter publication status', on: { change: e => { state.status = e.target.value; showWalkResults() } } }, [['all','All statuses'], ['live','Live'], ['soon','Coming soon'], ['draft','Draft'],['archived','Archived']].map(([v,l]) => el('option', { value:v, selected: state.status === v }, l)))
    main.append(button('New draft', () => openEditor(), { id: 'new-draft', class: 'primary new-draft' }), el('div', { class: 'summary' }, el('div', {}, el('span', {}, 'Walks on page'), el('strong', {}, state.rows.length)), el('div', {}, el('span', {}, 'Live on page'), el('strong', {}, state.rows.filter(r => walkStatus(r)==='live').length)), el('div', {}, el('span', {}, 'Drafts on page'), el('strong', {}, state.rows.filter(r => ['draft','soon'].includes(walkStatus(r))).length))), el('div', { class: 'toolbar' }, input, filter, el('label',{class:'edit-check'},el('input',{type:'checkbox',checked:state.includeArchived,disabled:state.actionBusy,on:{change:e=>{state.includeArchived=e.target.checked;state.status='all';loadSection('walks',0)}}}),'Include archived'), el('span', { id: 'result-count', role: 'status', class: 'muted' }, `${filteredRows().length} of ${state.rows.length} on this page`)))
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
