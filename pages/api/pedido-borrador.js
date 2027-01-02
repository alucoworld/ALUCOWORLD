import { getData, setData } from '../../lib/data'

// Borrador del proximo pedido de contenedor (T34...). Un solo borrador a la vez.
export default async function handler(req, res) {
  const K = 'pedido-borrador'
  if (req.method === 'GET') { const d = await getData(K); return res.status(200).json(Array.isArray(d) ? null : d) }
  if (req.method === 'PUT') { await setData(K, req.body || {}); return res.status(200).json({ ok: true }) }
  res.status(405).end()
}
