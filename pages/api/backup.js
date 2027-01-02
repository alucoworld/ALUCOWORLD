import { getData } from '../../lib/data'

// Descarga de backup: /api/backup (JSON completo) o /api/backup?formato=csv&tabla=ventas|cobros|taller
const csv = rows => {
  const cols = [...new Set(rows.flatMap(r => Object.keys(r)))]
  const esc = v => { const s = v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v); return /[",;\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  return '\ufeff' + [cols.join(';'), ...rows.map(r => cols.map(c => esc(r[c])).join(';'))].join('\n')
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end()
  const hoy = new Date(Date.now() - 3 * 3600 * 1000).toISOString().slice(0, 10)
  const [ventas, cobros, taller, ctaAle, ppto, obrasP] = await Promise.all([getData('ventas'), getData('cobros'), getData('taller-alfredo'), getData('cuenta-alejandro'), getData('presupuestos'), getData('obras-ppto')])
  if (req.query.formato === 'csv') {
    const t = req.query.tabla || 'ventas'
    const rows = t === 'cobros' ? cobros : t === 'taller' ? taller : ventas
    res.setHeader('Content-Type', 'text/csv; charset=utf-8')
    res.setHeader('Content-Disposition', `attachment; filename="alucoworld-${t}-${hoy}.csv"`)
    return res.status(200).send(csv(rows))
  }
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="alucoworld-backup-${hoy}.json"`)
  res.status(200).send(JSON.stringify({ fecha: hoy, ventas, cobros, 'taller-alfredo': taller, 'cuenta-alejandro': ctaAle, presupuestos: ppto, 'obras-ppto': obrasP }))
}
