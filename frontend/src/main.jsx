import { createRoot } from 'react-dom/client'
// Bundle the typefaces with the walker UI so the offline shell uses the
// same typography as the connected app. The bundled font-license notices are distributed in public/font-licenses.
import '@fontsource/cormorant-garamond/600.css'
import '@fontsource/dm-sans/400.css'
import '@fontsource/dm-sans/500.css'
import '@fontsource/dm-sans/600.css'
import '@fontsource/dm-sans/700.css'
import '@fontsource/special-elite/400.css'
import './styles.css'
import App from './App.jsx'
createRoot(document.getElementById('root')).render(<App />)

// Offline shell + installable app. Production builds only, so local development is never served from a stale cache.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  import('virtual:pwa-register').then(m => m.registerSW({ immediate: true }))
}
