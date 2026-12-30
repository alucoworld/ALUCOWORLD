import crypto from 'crypto'
import { getData } from '../../lib/data'

// Canjea el link de acceso de Claude por una cookie (valida hasta que venza o se revoque).
export default async function handler(req, res) {
  const t = String(req.query.t || '')
  let reg = {}
  try { reg = (await getData('acceso-claude')) || {}; if (Array.isArray(reg)) reg = {} } catch {}
  const hash = crypto.createHash('sha256').update(t).digest('hex')
  if (!t || !reg.hash || reg.hash !== hash || !(reg.exp > Date.now())) return res.status(401).send('Link inválido o vencido.')
  const seg = Math.floor((reg.exp - Date.now()) / 1000)
  res.setHeader('Set-Cookie', `aw_claude=${t}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${seg}`)
  res.redirect(302, '/')
}
