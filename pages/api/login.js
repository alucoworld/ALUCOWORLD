import crypto from 'crypto'
import { getData, setData } from '../../lib/data'

const b32 = s => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = '', out = []; for (const ch of s.replace(/=+$/, '').toUpperCase().replace(/\s/g, '')) { const i = A.indexOf(ch); if (i < 0) continue; bits += i.toString(2).padStart(5, '0') } for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(out) }
const totp = (secret, t) => { const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(Math.floor(t / 30000))); const h = crypto.createHmac('sha1', b32(secret)).update(buf).digest(); const o = h[19] & 15; const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]; return String(n % 1000000).padStart(6, '0') }
const igual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest())

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).end()
  const pass = process.env.APP_PASSWORD, secret = process.env.TOTP_SECRET
  if (!pass) return res.status(200).json({ ok: true })
  let lock = {}
  try { lock = (await getData('login-lock')) || {}; if (Array.isArray(lock)) lock = {} } catch {}
  if (lock.hasta && Date.now() < lock.hasta) return res.status(429).json({ error: 'Demasiados intentos. Probá de nuevo en unos minutos.' })
  const { password = '', code = '' } = req.body || {}
  const vpass = process.env.APP_VIEW_PASSWORD
  if (vpass && password && igual(password, vpass) && !igual(password, pass)) {
    try { await setData('login-lock', { fallos: 0 }) } catch {}
    const vexp = String(Date.now() + 30 * 24 * 3600 * 1000)
    const vsig = crypto.createHmac('sha256', vpass + ':' + pass).update(vexp + ':view').digest('hex')
    res.setHeader('Set-Cookie', `aw_view=${vexp}.${vsig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`)
    return res.status(200).json({ ok: true, rol: 'view' })
  }
  const okPass = igual(password, pass)
  let okCode = true
  if (secret) { const t = Date.now(); okCode = [-30000, 0, 30000].some(d => igual(String(code).replace(/\s/g, ''), totp(secret, t + d))) }
  if (!(okPass && okCode)) {
    const fallos = (lock.fallos || 0) + 1
    try { await setData('login-lock', fallos >= 5 ? { fallos: 0, hasta: Date.now() + 15 * 60000 } : { fallos }) } catch {}
    return res.status(401).json({ error: 'Contraseña o código incorrectos.' })
  }
  try { await setData('login-lock', { fallos: 0 }) } catch {}
  const exp = String(Date.now() + 30 * 24 * 3600 * 1000)
  const sig = crypto.createHmac('sha256', pass + ':' + (secret || '')).update(exp).digest('hex')
  res.setHeader('Set-Cookie', `aw_session=${exp}.${sig}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${30 * 24 * 3600}`)
  return res.status(200).json({ ok: true })
}
