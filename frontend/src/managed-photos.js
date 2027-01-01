// Only API-issued, same-origin signed JPEGs may replace editorial fallbacks.
export function managedPhoto(value, apiBase, page = globalThis.location?.href) {
  if (typeof value !== 'string' || !apiBase) return null
  try {
    const base = new URL(apiBase, page), url = value.startsWith('/media/') ? new URL(value, page) : new URL(value)
    if (url.origin !== base.origin || url.username || url.password || url.hash ||
        (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(url.hostname))) ||
        !/^\/media\/images\/tours\/[0-9a-f-]{36}\/[0-9a-f]{32}\.(jpg|webp)$/.test(url.pathname) ||
        !url.searchParams.get('sig') || !url.searchParams.get('exp')) return null
    return url.href
  } catch { return null }
}
export function managedGallery(values, apiBase, page) {
  return Array.isArray(values) ? values.map(value => managedPhoto(value, apiBase, page)).filter(Boolean).slice(0,3) : []
}
