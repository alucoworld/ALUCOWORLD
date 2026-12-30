import crypto from 'crypto'
import { setData } from '../../lib/data'

// Genera / revoca el link de acceso temporal para Claude (solo el administrador). Se guarda solo el hash del token.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.headers['x-rol'] !== 'admin') return res.status(403).json({ error: 'solo administrador' })
  if (req.method === 'DELETE') { await setData('acceso-claude', { revocado: true }); return res.status(200).json({ ok: true }) }
  if (req.method !== 'POST') return res.status(405).end()
  const token = crypto.randomBytes(32).toString('hex')
  const exp = Date.now() + 30 * 24 * 3600 * 1000
  await setData('acceso-claude', { hash: crypto.createHash('sha256').update(token).digest('hex'), exp })
  const host = req.headers['x-forwarded-host'] || req.headers.host
  return res.status(200).json({ url: `https://${host}/api/entrar?t=${token}`, exp })
}
