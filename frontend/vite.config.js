import { defineConfig, searchForWorkspaceRoot } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  server: { fs: { allow: [searchForWorkspaceRoot(process.cwd()), fileURLToPath(new URL('../shared', import.meta.url))] } },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/apple-touch-icon.png', 'brand/footnotes-wordmark.png', 'images/malleshwaram.jpg', 'images/basavanagudi.jpg', 'images/rt-nagar.jpg', 'stamps/basavanagudi.webp'],
      manifest: {
        name: 'Footnotes of Bangalore',
        short_name: 'Footnotes',
        description: 'Self-guided audio walking tours of Bangalore neighbourhoods.',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#F6F2E9',
        theme_color: '#F6F2E9',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        // Include locally bundled fonts in the installed offline shell.
        globPatterns: ['**/*.{js,css,html,woff,woff2}'],
        // The API is never cached by the service worker: purchases, sessions and signed audio URLs must always be live.
        // Walk audio is stored separately by the app (Cache API "nob-audio-v1").
        runtimeCaching: [
          { urlPattern: /^https:\/\/tile\.openstreetmap\.org\/.*/i, handler: 'CacheFirst', options: { cacheName: 'nob-map-tiles', expiration: { maxEntries: 300, maxAgeSeconds: 7 * 24 * 3600 }, cacheableResponse: { statuses: [0, 200] } } },
          { urlPattern: /^https:\/\/upload\.wikimedia\.org\/.*/i, handler: 'CacheFirst', options: { cacheName: 'nob-photos', expiration: { maxEntries: 60, maxAgeSeconds: 30 * 24 * 3600 }, cacheableResponse: { statuses: [0, 200] } } },
        ],
      },
    }),
  ],
})
