import { NextResponse } from 'next/server'

// Protege /api/*: si en Vercel existe la variable APP_KEY, todo pedido tiene que traer
// el header x-app-key con ese valor. Si APP_KEY no existe, no bloquea nada.
export const config = { matcher: '/api/:path*' }

export function middleware(req) {
  const key = process.env.APP_KEY
  if (!key) return NextResponse.next()
  if (req.headers.get('x-app-key') === key) return NextResponse.next()
  return new NextResponse(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
}
