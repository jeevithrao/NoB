/** Admin API client. Access token is held only in this closure, never in browser storage.
 * The dedicated admin login checks role before issuing tokens. The server-side
 * /admin/* authorization probe remains a defense-in-depth check.
 */
export class AdminError extends Error {
  constructor(message, status = 0) { super(message); this.name = 'AdminError'; this.status = status }
}

export function createAdminApi({ base, fetcher = globalThis.fetch, onExpired = () => {}, deviceId, timeoutMs = 12000 }) {
  const target = new URL(base)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
  if ((target.protocol !== 'https:' && !(loopback && target.protocol === 'http:')) || target.username || target.password || target.search || target.hash) {
    throw new Error('Admin API must use HTTPS or local HTTP.')
  }
  const root = target.href.replace(/\/$/, '')
  const device = deviceId || `admin-${globalThis.crypto.randomUUID()}`
  let token = null, generation = 0, signingIn = false, signingOut = false
  const clear = () => { token = null; generation++ }
  async function request(path, { method = 'GET', body, bearer = null, multipart = false, audio = false, image = false, photo = false, deadline = timeoutMs } = {}) {
    const headers = { Accept: image ? (image==='webp'?'image/webp':'image/webp, image/jpeg') : audio ? 'audio/mpeg' : 'application/json' }
    if (bearer) headers.Authorization = `Bearer ${bearer}`
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), deadline)
    try {
      const res = await fetcher(root + path, { method, headers, body: body === undefined ? undefined : multipart ? body : JSON.stringify(body), cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal })
      if (image && res.ok) {
        if (!(image==='webp'?/^image\/webp(?:;|$)/i:/^image\/(?:jpeg|webp)(?:;|$)/i).test(res.headers.get('Content-Type') || '')) throw new AdminError('Invalid photo response.')
        const blob = await res.blob()
        if (!blob.size || blob.size > (image==='webp'?512*1024:8*1024*1024)) throw new AdminError('Invalid photo size.')
        return blob
      }
      if (audio && res.ok) {
        if (!/^audio\/mpeg(?:;|$)/i.test(res.headers.get('Content-Type') || '')) throw new AdminError('Invalid audio response.')
        const blob = await res.blob()
        if (!blob.size || blob.size > 25 * 1024 * 1024) throw new AdminError('Audio preview exceeds the supported size or is empty.')
        return blob
      }
      if (res.status === 204) return null
      let data
      try { data = await res.json() } catch { throw new AdminError(res.ok ? 'Invalid API response.' : 'Server request failed.', res.status) }
      if (!res.ok) {
        const conflict = data?.error?.code === 'AUDIO_CONVERSION_TIMEOUT' ? 'Audio conversion took too long. Try a shorter recording.' : data?.error?.code === 'AUDIO_CONVERTER_UNAVAILABLE' ? 'The audio converter is unavailable. Ask the server administrator to rebuild the backend.' : res.status === 413 ? (photo || image ? 'Photo exceeds 8 MB.' : 'Audio exceeds the upload limit.') : res.status === 415 ? (photo ? 'Choose a valid still JPEG, PNG or WebP (up to 16 megapixels).' : 'Choose a valid audio-only MP3, M4A, MP4, AAC, WAV or Ogg file.') : res.status === 409 ? (data?.error?.code === 'STOP_HAS_QUESTS' ? 'Move or remove the checkpoint’s quests before archiving it.' : 'Draft changed, is live, or has existing purchases. Reload the walk before editing.') : null
        const message = conflict || (res.status === 401 ? 'Sign-in failed or your session expired.' : res.status === 403 ? 'Administrator access is required.' : res.status === 429 ? 'Too many requests. Try again shortly.' : res.status === 422 ? 'Check the draft fields and try again.' : 'Server request failed. Please try again.')
        throw new AdminError(message, res.status)
      }
      return data
    } catch (e) {
      if (e instanceof AdminError) throw e
      throw new AdminError(e?.name === 'AbortError' ? 'Request timed out. Try again.' : 'Cannot reach the server. Check your connection.')
    } finally { clearTimeout(timer) }
  }
  async function login(email, password) {
    if (signingIn || signingOut || token) throw new AdminError('An authentication operation is already active.')
    signingIn = true
    const attempt = ++generation
    try {
      const result = await request('/auth/admin/login', { method: 'POST', body: { email: email.trim(), password, device_identifier: device } })
      if (result?.user?.role !== 'admin' || typeof result.access_token !== 'string' || !result.access_token) throw new AdminError('Administrator access is required.', 403)
      // Verify server-enforced authorization before committing a token to the admin session.
      const probe = await request('/admin/tours?limit=1&offset=0', { bearer: result.access_token })
      if (!Array.isArray(probe)) throw new AdminError('Invalid admin API response.')
      if (attempt !== generation) throw new AdminError('Sign-in was cancelled.')
      token = result.access_token // discard refresh token; reauthentication is deliberate.
      return { email: result.user.email, full_name: result.user.full_name }
    } finally { signingIn = false }
  }
  async function protectedGet(path, options = {}) {
    if (!token) throw new AdminError('Sign in first.', 401)
    const attempt = generation, bearer = token
    try {
      const result = await request(path, { ...options, bearer })
      if (attempt !== generation) throw new AdminError('Session changed. Request discarded.', 401)
      return result
    } catch (e) {
      if (attempt === generation && [401, 403].includes(e.status)) { clear(); onExpired(e.message) }
      throw e
    }
  }
  async function logout() {
    if (signingOut) return
    signingOut = true
    const bearer = token
    clear() // clear even if server is unreachable
    try { if (bearer) await request('/auth/logout', { method: 'POST', bearer }) }
    finally { signingOut = false }
  }
  const page = (path, limit, offset, extra = "") => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) throw new AdminError('Invalid page.')
    return protectedGet(`${path}?limit=${limit}&offset=${offset}${extra}`).then(rows => { if (!Array.isArray(rows)) throw new AdminError('Invalid list response.'); return rows })
  }
  const checkedId = id => {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AdminError('Invalid tour ID.')
    return id
  }
  const tour = id => {
    checkedId(id)
    return protectedGet(`/admin/tours/${id}`).then(data => { if (!data || data.id !== id || !Array.isArray(data.problems) || !Array.isArray(data.stops)) throw new AdminError('Invalid tour response.'); return data })
  }
  const permitted = new Set(['name','city','description','price_paise','is_free','duration_min','distance_km','theme','difficulty','start_point','neighbourhood_id','is_featured','coming_soon','recommended_windows','timing_note','languages'])
  const draftBody = body => {
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !permitted.has(k))) throw new AdminError('Invalid draft fields.')
    return body
  }
  const draftResult = (data, id = null) => {
    if (!data || data.is_published !== false || (id && data.id !== id)) throw new AdminError('Draft save could not be confirmed. Reload before retrying.')
    checkedId(data.id)
    return data
  }
  const createDraft = body => protectedGet('/admin/tours', { method: 'POST', body: draftBody(body) }).then(data => draftResult(data))
  const updateDraft = (id, version, body) => {
    checkedId(id)
    if (!Number.isSafeInteger(version) || version < 1) throw new AdminError('A valid draft version is required.')
    return protectedGet(`/admin/tours/${id}?draft_version=${version}`, { method: 'PUT', body: draftBody(body) }).then(data => draftResult(data, id))
  }
  const neighbourhoods = city => {
    if (typeof city !== 'string' || !city.trim() || city.length > 100) throw new AdminError('Enter a valid city.')
    return protectedGet(`/neighbourhoods?${new URLSearchParams({city:city.trim(),include_empty:'true'})}`).then(rows => {
      if (!Array.isArray(rows)) throw new AdminError('Invalid neighbourhood response.')
      return rows
    })
  }
  const stopPath = (tid, sid = null) => `/admin/tours/${checkedId(tid)}/stops${sid === null ? '' : `/${checkedId(sid)}`}`
  const guard = (path, version) => {
    if (!Number.isSafeInteger(version) || version < 1) throw new AdminError('A valid draft version is required.')
    return `${path}?draft_version=${version}`
  }
  const stopFieldsOnly = body => {
    const keys = ['name','lat','lng','trigger_radius_m','blurb','narrative_text']
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k=>!keys.includes(k))) throw new AdminError('Invalid stop fields.')
    return body
  }
  const checkStop = (data, id = null) => {
    if (!data || (id && data.id !== id)) throw new AdminError('Stop save could not be confirmed. Reload before retrying.')
    checkedId(data.id)
    return data
  }
  const createStop = (tid, version, body) => protectedGet(guard(stopPath(tid),version), {method:'POST',body:stopFieldsOnly(body)}).then(data=>checkStop(data))
  const updateStop = (tid, sid, version, body) => protectedGet(guard(stopPath(tid,sid),version), {method:'PUT',body:stopFieldsOnly(body)}).then(data=>checkStop(data,sid))
  const reorderStops = (tid, version, ids) => {
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 || new Set(ids).size !== ids.length) throw new AdminError('Send every active stop once.')
    ids.forEach(checkedId)
    return protectedGet(guard(`${stopPath(tid)}/order`,version), {method:'PUT',body:{stop_ids:ids}}).then(data=>{
      if (!Array.isArray(data) || data.length!==ids.length || data.some((s,i)=>s.id!==ids[i])) throw new AdminError('Stop order could not be confirmed. Reload before retrying.')
      return data
    })
  }
  const setArchived = (tid, sid, version, archive) => {
    if (typeof archive !== 'boolean') throw new AdminError('Invalid archive action.')
    return protectedGet(guard(`${stopPath(tid,sid)}/${archive?'archive':'restore'}`,version), {method:'POST'}).then(data=>checkStop(data,sid))
  }
  const uploadAudio = (tid, sid, version, file) => {
    if (!(file instanceof Blob) || !file.size || file.size > 25*1024*1024 || !/\.(?:mp3|m4a|mp4|aac|wav|ogg)$/i.test(file.name || '')) throw new AdminError('Choose a supported audio file no larger than 25 MB.')
    const data = new FormData(); data.append('file',file,file.name)
    return protectedGet(guard(`${stopPath(tid,sid)}/audio`,version), {method:'POST',body:data,multipart:true,deadline:180000}).then(x=>checkStop(x,sid))
  }
  const removeAudio = (tid,sid,version) => protectedGet(guard(`${stopPath(tid,sid)}/audio`,version),{method:'DELETE'}).then(data=>{
    const stop=checkStop(data,sid)
    if(stop.audio_filename!==null)throw new AdminError('Audio removal could not be confirmed. Reload before retrying.')
    return stop
  })
  const previewAudio = (tid,sid) => protectedGet(`${stopPath(tid,sid)}/audio`,{audio:true,deadline:60000})
  const photoPath = (tid,slot) => {
    if (!['cover','gallery-1','gallery-2','gallery-3'].includes(slot)) throw new AdminError('Invalid photo slot.')
    return `/admin/tours/${checkedId(tid)}/photos/${slot}`
  }
  const photoResult = (data,tid,version) => {
    if (!data || data.id!==tid || data.is_published!==false || data.content_version!==version+1 || !Array.isArray(data.gallery_images)) throw new AdminError('Photo change could not be confirmed. Reload before retrying.')
    return data
  }
  const uploadPhoto = (tid,slot,version,file) => {
    if (!(file instanceof Blob) || !file.size || file.size>8*1024*1024 || !/\.(jpe?g|png|webp)$/i.test(file.name||'')) throw new AdminError('Choose a JPEG, PNG or WebP up to 8 MB.', 422)
    const body=new FormData();body.append('file',file,file.name)
    return protectedGet(guard(photoPath(tid,slot),version),{method:'PUT',body,multipart:true,photo:true,deadline:120000}).then(data=>photoResult(data,tid,version))
  }
  const removePhoto = (tid,slot,version) => protectedGet(guard(photoPath(tid,slot),version),{method:'DELETE',photo:true}).then(data=>photoResult(data,tid,version))
  const previewPhoto = (tid,slot) => protectedGet(photoPath(tid,slot),{image:true,deadline:60000})
  const updateRoute = (tid, version, body) => {
    if (!body || body.type !== 'LineString' || !Array.isArray(body.coordinates) || body.coordinates.length < 2 || body.coordinates.length > 5000 || body.coordinates.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)||Math.abs(p[0])>180||Math.abs(p[1])>90)) throw new AdminError('Invalid route coordinates.')
    return protectedGet(guard(`/admin/tours/${checkedId(tid)}/route`,version),{method:'PUT',body:{type:'LineString',coordinates:body.coordinates}}).then(data=>{
      if(!data||data.id!==tid||data.is_published!==false||data.content_version!==version+1||JSON.stringify(data.route)!==JSON.stringify(body))throw new AdminError('Route save could not be confirmed. Reload before retrying.')
      return data
    })
  }
  const setPublication = (tid, version, publish) => {
    if(typeof publish!=='boolean')throw new AdminError('Invalid publication action.')
    const action=publish?'publish':'unpublish'
    return protectedGet(guard(`/admin/tours/${checkedId(tid)}/${action}`,version),{method:'POST'}).then(data=>{
      if(!data||data.id!==tid||data.is_published!==publish||data.content_version!==version+1)throw new AdminError('Publication result could not be confirmed. Reload before retrying.')
      return data
    })
  }
  const changeArchive = (id, version, archive) => protectedGet(guard(`/admin/tours/${checkedId(id)}/${archive?'archive':'restore'}`,version),{method:'POST'}).then(data=>{
    if(!data || data.id!==id || Boolean(data.archived_at)!==archive) throw new AdminError('Archive result could not be confirmed. Reload before retrying.')
    return data
  })
  const copyDraft = (id,version) => protectedGet(guard(`/admin/tours/${checkedId(id)}/copy-draft`,version),{method:'POST'}).then(data=>draftResult(data))
  const questPath = id => `/admin/tours/${checkedId(id)}/quests`
  const questResult = (data,id) => {
    if(!data||data.tour_id!==id||!Number.isSafeInteger(data.content_version)||data.content_version<1||typeof data.draft_editable!=='boolean'||!Array.isArray(data.stops)||!Array.isArray(data.quests))
      throw new AdminError('Invalid quest response. Reload the walk.')
    return data
  }
  const getQuests = id => protectedGet(questPath(id)).then(data=>questResult(data,id))
  const replaceQuests = (id,version,quests) => {
    if(!Array.isArray(quests)||quests.length>100)throw new AdminError('Invalid quest list.')
    return protectedGet(guard(questPath(id),version),{method:'PUT',body:{quests}}).then(data=>{
      const saved=questResult(data,id)
      const fields=q=>[q.id,q.stop_id,q.kind,q.prompt,q.hint,q.choices,q.correct_option_index,q.historical_reference??null]
      if(saved.content_version!==version+1||!saved.draft_editable||JSON.stringify(saved.quests.map(fields))!==JSON.stringify(quests.map(fields)))
        throw new AdminError('Quest save could not be confirmed. Reload before retrying.')
      return saved
    })
  }
  const referencePath=(tid,qid)=>questPath(tid)+'/'+checkedId(qid)+'/reference'
  const attachQuestReference=(tid,qid,version,file,metadata)=>{
    if(!file||file.size<1||file.size>8*1024*1024)throw new AdminError('Choose a photo up to 8 MB.')
    const body=new FormData()
    for(const k of ['title','era','credit','source_url','rights','rights_note'])body.append(k,String(metadata[k]||''))
    body.append('permission_confirmed','true');body.append('file',file)
    return protectedGet(guard(referencePath(tid,qid),version),{method:'PUT',multipart:true,photo:true,body,deadline:120000}).then(data=>{
      const saved=questResult(data,tid)
      if(saved.content_version!==version+1||!saved.draft_editable||!saved.quests.some(q=>q.id===qid&&q.historical_reference?.image_id))
        throw new AdminError('Reference save could not be confirmed. Reload the walk.')
      return saved
    })
  }
  const previewQuestReference=(tid,qid)=>protectedGet(referencePath(tid,qid),{image:'webp'})
  return Object.freeze({ login, logout, getQuests, replaceQuests, attachQuestReference, previewQuestReference, uploadPhoto, removePhoto, previewPhoto, changeArchive, copyDraft, setPublication, updateRoute, createDraft, updateDraft, neighbourhoods, createStop, updateStop, reorderStops, setArchived, uploadAudio, removeAudio, previewAudio, isSignedIn: () => Boolean(token), tours: (limit = 25, offset = 0, includeArchived = false) => page('/admin/tours', limit, offset, includeArchived?'&include_archived=true':''), tour, purchases: (limit = 25, offset = 0) => page('/admin/purchases', limit, offset), audit: (limit = 25, offset = 0) => page('/admin/audit', limit, offset) })
}

