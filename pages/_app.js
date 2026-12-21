import '../styles/globals.css'
import { useEffect } from 'react'
import { flushQueue } from '../lib/offline'

// Si el servidor responde 401 (sesion vencida o sin login), manda a la pantalla de ingreso.
if (typeof window !== 'undefined' && !window.__awFetch) {
  window.__awFetch = true
  const orig = window.fetch.bind(window)
  window.fetch = async (u, o) => {
    const r = await orig(u, o)
    try {
      const path = new URL(typeof u === 'string' ? u : u.url, location.origin).pathname
      if (r.status === 401 && path.startsWith('/api/') && path !== '/api/login' && location.pathname !== '/login') window.location.href = '/login'
    } catch {}
    return r
  }
}

export default function App({ Component, pageProps }) {
  useEffect(() => {
    // Register service worker
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }
    // Flush queue when coming back online
    window.addEventListener('online', flushQueue)
    flushQueue()
    return () => window.removeEventListener('online', flushQueue)
  }, [])

  return <Component {...pageProps} />
}
