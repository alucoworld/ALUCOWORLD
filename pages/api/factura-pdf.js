import { getData, setData } from '../../lib/data'

// PDF de la factura, guardado aparte por numero de factura (lo usan Presupuestos y Ventas).
export const config = { api: { bodyParser: { sizeLimit: '4mb' } } }
export default async function handler(req, res) {
  const fac = String(req.query.fac || '').replace(/[^\w-]/g, '')
  if (!fac) return res.status(400).json({ error: 'falta fac' })
  const key = 'fac-pdf-' + fac
  if (req.method === 'GET') {
    const d = await getData(key)
    return res.status(200).json(d && d.data ? d : null)
  }
  if (req.method === 'POST') {
    const b = req.body || {}
    if (typeof b.data !== 'string' || !b.data.startsWith('data:application/pdf')) return res.status(400).json({ error: 'solo PDF' })
    await setData(key, { name: String(b.name || 'Factura ' + fac + '.pdf').slice(0, 120), data: b.data })
    return res.status(200).json({ ok: true })
  }
  if (req.method === 'DELETE') { await setData(key, {}); return res.status(200).json({ ok: true }) }
  res.status(405).end()
}
