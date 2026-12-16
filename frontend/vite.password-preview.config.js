// Serve a BUILT frontend (not the Vite development server) to a temporary
// phone tunnel. Forward walker routes only; never publish admin or API docs.
import { defineConfig } from 'vite'

const auth = /^\/api\/auth\/(signup|login|refresh|logout|me)\/?$/
const walker = /^\/api\/(tours|neighbourhoods|me|purchases|sessions|saved-tours|reviews|legal)(\/|$)/
const media = /^\/media\/(audio|images)\//
const health = /^\/api\/health(\/ready)?$/
const safePath = value => {
  const p = (value || '').split('?')[0]
  if (!p.startsWith('/') || /[%\\]|\/\.\.?($|\/)|\/\//.test(p)) return ''
  return p
}
const proxy = {
  target: 'http://127.0.0.1:18000',
  changeOrigin: true,
  bypass(req) {
    const p = safePath(req.url)
    return auth.test(p) || walker.test(p) || media.test(p) || health.test(p) ? undefined : false
  },
  rewrite: path => path.replace(/^\/api(?=\/)/, ''),
}
export default defineConfig({
  preview: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    allowedHosts: ['localhost'],
    proxy: { '^/(api|media)(/|$)': proxy },
  },
})
