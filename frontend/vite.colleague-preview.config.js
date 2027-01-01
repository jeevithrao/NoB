// Serve the built customer app, not source files or the Vite dev server.
import { defineConfig } from 'vite'
export function colleaguePathAllowed(value) {
  const p = String(value || '').split('?')[0]
  if (!p.startsWith('/') || /[%\\]|\/\.\.?($|\/)|\/\//.test(p)) return false
  if (/^\/api\/tours\/local-rehearsal(?:\/|$)/i.test(p)) return false
  return /^\/api\/auth\/(signup|login|refresh|logout|me)\/?$/.test(p)
    || /^\/api\/(tours|neighbourhoods|me|purchases|sessions|saved-tours|reviews|legal)(\/|$)/.test(p)
    || /^\/(?:api\/)?media\/(audio|images)\//.test(p)
    || /^\/api\/health(?:\/ready)?\/?$/.test(p)
}
export default defineConfig({
  build: { outDir: process.env.NOB_COLLEAGUE_DIST || 'dist' },
  preview: {
    host: '127.0.0.1', port: 5175, strictPort: true, allowedHosts: ['localhost'],
    proxy: {
      '^/(api|media)(/|$)': {
        target: 'http://127.0.0.1:18001', changeOrigin: true,
        bypass: req => colleaguePathAllowed(req.url) ? undefined : false,
        rewrite: p => p.replace(/^\/api(?=\/)/, ''),
      },
    },
  },
})
