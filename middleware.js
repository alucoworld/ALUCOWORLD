import { NextResponse } from 'next/server'

// Login con contrasena + codigo de verificacion (TOTP). Se activa solo si en Vercel existe APP_PASSWORD.
const ABIERTOS = ['/login', '/api/login', '/api/entrar', '/api/cron-backup', '/sw.js', '/manifest.json', '/favicon.ico', '/logo-blanco.png', '/icon-192.png', '/icon-512.png']
export const config = { matcher: '/((?!_next/static|_next/image).*)' }

const enc = new TextEncoder()
async function firma(msg, clave) {
  const k = await crypto.subtle.importKey('raw', enc.encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

// Pasa la request con el rol puesto en un header interno (siempre pisado aca, el cliente no lo puede falsificar)
function conRol(req, rol) {
  const h = new Headers(req.headers)
  h.set('x-rol', rol)
  return NextResponse.next({ request: { headers: h } })
}

export async function middleware(req) {
  const pass = process.env.APP_PASSWORD
  if (!pass) return conRol(req, 'admin')
  const { pathname } = req.nextUrl
  if (ABIERTOS.includes(pathname)) return NextResponse.next()
  const c = req.cookies.get('aw_session')?.value || ''
  const [exp, sig] = c.split('.')
  if (exp && sig && Number(exp) > Date.now()) {
    const esperada = await firma(exp, pass + ':' + (process.env.TOTP_SECRET || ''))
    if (esperada === sig) return conRol(req, 'admin')
  }
  // Acceso temporal de Claude: cookie con token; se valida contra el hash guardado (se puede revocar desde la app)
  const ct = req.cookies.get('aw_claude')?.value
  if (ct && process.env.KV_REST_API_URL) {
    try {
      const h = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(ct)))).map(b => b.toString(16).padStart(2, '0')).join('')
      const r = await fetch(process.env.KV_REST_API_URL + '/get/acceso-claude', { headers: { Authorization: 'Bearer ' + process.env.KV_REST_API_TOKEN }, cache: 'no-store' })
      let reg = (await r.json()).result
      if (typeof reg === 'string') reg = JSON.parse(reg)
      if (reg && reg.hash === h && reg.exp > Date.now()) return conRol(req, 'claude')
    } catch {}
  }
  // Acceso de solo lectura (oficina): clave aparte APP_VIEW_PASSWORD, sin codigo. Solo puede leer.
  const vpass = process.env.APP_VIEW_PASSWORD
  if (vpass) {
    const [vexp, vsig] = (req.cookies.get('aw_view')?.value || '').split('.')
    if (vexp && vsig && Number(vexp) > Date.now() && (await firma(vexp + ':view', vpass + ':' + pass)) === vsig) {
      const lee = req.method === 'GET' || req.method === 'HEAD'
      if (lee && pathname !== '/api/backup' && pathname !== '/api/cron-backup') return conRol(req, 'view')
      return new NextResponse(JSON.stringify({ error: 'solo_lectura' }), { status: 403, headers: { 'Content-Type': 'application/json' } })
    }
  }
  if (pathname.startsWith('/api/')) return new NextResponse(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
  return NextResponse.redirect(new URL('/login', req.url))
}
