// Public configuration only. No secrets belong in this file.
// Production: replace /api only if the trusted reverse proxy uses a different prefix.
const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
export const API_BASE = local ? 'http://localhost:8000' : new URL('/api/', location.origin).href
