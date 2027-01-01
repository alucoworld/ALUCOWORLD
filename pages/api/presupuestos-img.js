import { getData, setData } from '../../lib/data'

// Planos / fotos del anexo de un presupuesto de obra (se guardan aparte para no engordar la lista de presupuestos).
export const config = { api: { bodyParser: { sizeLimit: '4mb' } } }
export default async function handler(req, res) {
  const id = String(req.query.id || '').replace(/[^\w-]/g, '')
  if (!id) return res.status(400).json({ error: 'falta id' })
  const key = 'ppto-img-' + id
  if (req.method === 'GET') return res.status(200).json(await getData(key))
  if (req.method === 'POST') {
    const imgs = ((req.body || {}).imgs || []).filter(x => typeof x === 'string' && x.startsWith('data:image/')).slice(0, 8)
    await setData(key, imgs)
    return res.status(200).json({ ok: true, n: imgs.length })
  }
  if (req.method === 'DELETE') { await setData(key, []); return res.status(200).json({ ok: true }) }
  res.status(405).end()
}
