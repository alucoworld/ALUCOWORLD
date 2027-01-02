import { getData, setData } from '../../lib/data'

// Lo llama Vercel Cron el dia 1 de cada mes. Guarda una copia en la base (ultimos 12 meses).
export default async function handler(req, res) {
  if (!String(req.headers['user-agent'] || '').startsWith('vercel-cron')) return res.status(403).json({ error: 'solo cron' })
  const mes = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 7)
  const [ventas, cobros, taller, ctaAle, ppto, obrasP] = await Promise.all([getData('ventas'), getData('cobros'), getData('taller-alfredo'), getData('cuenta-alejandro'), getData('presupuestos'), getData('obras-ppto')])
  if (!ventas.length) return res.status(500).json({ error: 'ventas vacio, no se guarda' })
  await setData('backup-' + mes, { fecha: new Date().toISOString(), ventas, cobros, 'taller-alfredo': taller, 'cuenta-alejandro': ctaAle, presupuestos: ppto, 'obras-ppto': obrasP })
  let idx = await getData('backup-index')
  idx = [...new Set([...idx, mes])].sort()
  await setData('backup-index', idx.slice(-12))
  res.status(200).json({ ok: true, mes, ventas: ventas.length, cobros: cobros.length })
}
