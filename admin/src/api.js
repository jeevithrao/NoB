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
  async function request(path, { method = 'GET', body, bearer = null } = {}) {
    const headers = { Accept: 'application/json' }
    if (bearer) headers.Authorization = `Bearer ${bearer}`
    if (body !== undefined) headers['Content-Type'] = 'application/json'
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const res = await fetcher(root + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store', credentials: 'omit', redirect: 'error', signal: controller.signal })
      if (res.status === 204) return null
      let data
      try { data = await res.json() } catch { throw new AdminError(res.ok ? 'Invalid API response.' : 'Server request failed.', res.status) }
      if (!res.ok) {
        const conflict = res.status === 409 ? 'Draft changed, is live, or has existing purchases. Reload the walk before editing.' : null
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
  const page = (path, limit, offset) => {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200 || !Number.isSafeInteger(offset) || offset < 0) throw new AdminError('Invalid page.')
    return protectedGet(`${path}?limit=${limit}&offset=${offset}`).then(rows => { if (!Array.isArray(rows)) throw new AdminError('Invalid list response.'); return rows })
  }
  const checkedId = id => {
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AdminError('Invalid tour ID.')
    return id
  }
  const tour = id => {
    checkedId(id)
    return protectedGet(`/admin/tours/${id}`).then(data => { if (!data || data.id !== id || !Array.isArray(data.problems) || !Array.isArray(data.stops)) throw new AdminError('Invalid tour response.'); return data })
  }
  const permitted = new Set(['name','city','description','price_paise','is_free','duration_min','distance_km','theme','difficulty','start_point','neighbourhood_id','is_featured'])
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
  return Object.freeze({ login, logout, createDraft, updateDraft, neighbourhoods, isSignedIn: () => Boolean(token), tours: (limit = 25, offset = 0) => page('/admin/tours', limit, offset), tour, purchases: (limit = 25, offset = 0) => page('/admin/purchases', limit, offset), audit: (limit = 25, offset = 0) => page('/admin/audit', limit, offset) })
}
