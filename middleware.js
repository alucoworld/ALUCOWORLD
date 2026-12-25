import { NextResponse } from 'next/server'

// Login con contrasena + codigo de verificacion (TOTP). Se activa solo si en Vercel existe APP_PASSWORD.
const ABIERTOS = ['/login', '/api/login', '/api/cron-backup', '/sw.js', '/manifest.json', '/favicon.ico', '/logo-blanco.png', '/icon-192.png', '/icon-512.png']
export const config = { matcher: '/((?!_next/static|_next/image).*)' }

const enc = new TextEncoder()
async function firma(msg, clave) {
  const k = await crypto.subtle.importKey('raw', enc.encode(clave), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', k, enc.encode(msg))
  return Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, '0')).join('')
}

export async function middleware(req) {
  const pass = process.env.APP_PASSWORD
  if (!pass) return NextResponse.next()
  const { pathname } = req.nextUrl
  if (ABIERTOS.includes(pathname)) return NextResponse.next()
  const c = req.cookies.get('aw_session')?.value || ''
  const [exp, sig] = c.split('.')
  if (exp && sig && Number(exp) > Date.now()) {
    const esperada = await firma(exp, pass + ':' + (process.env.TOTP_SECRET || ''))
    if (esperada === sig) return NextResponse.next()
  }
  if (pathname.startsWith('/api/')) return new NextResponse(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
  return NextResponse.redirect(new URL('/login', req.url))
}
