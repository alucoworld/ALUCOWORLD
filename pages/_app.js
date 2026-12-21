import '../styles/globals.css'
import { useEffect } from 'react'
import { flushQueue } from '../lib/offline'

// Agrega el codigo de acceso a todos los pedidos a /api y lo pide una vez si el servidor lo exige.
if (typeof window !== 'undefined' && !window.__awFetch) {
  window.__awFetch = true
  const orig = window.fetch.bind(window)
  const esApi = u => { try { return new URL(typeof u === 'string' ? u : u.url, location.origin).pathname.startsWith('/api/') } catch { return false } }
  const conClave = (u, o) => {
    let k = ''
    try { k = localStorage.getItem('aw_key') || '' } catch {}
    return orig(u, k ? { ...(o || {}), headers: { ...((o && o.headers) || {}), 'x-app-key': k } } : o)
  }
  window.fetch = async (u, o) => {
    if (!esApi(u)) return orig(u, o)
    let r = await conClave(u, o)
    if (r.status === 401) {
      const k = window.prompt('Código de acceso de Alucoworld:')
      if (k) {
        try { localStorage.setItem('aw_key', k.trim()) } catch {}
        r = await conClave(u, o)
        if (r.status === 401) { try { localStorage.removeItem('aw_key') } catch {} }
      }
    }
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
