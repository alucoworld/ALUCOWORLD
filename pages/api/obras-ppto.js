import { getData, setData } from '../../lib/data'

// Presupuestos de obra (los de la serie vieja o nuevos) para calcular la utilidad por obra.
// Cada venta se asigna a una obra con el campo venta.ppto = numero.
export default async function handler(req, res) {
  const K = 'obras-ppto'
  if (req.method === 'GET') return res.status(200).json(await getData(K))
  if (req.method === 'POST') {
    const lista = await getData(K), b = req.body || {}
    if (!b.numero) return res.status(400).json({ error: 'falta numero' })
    if (lista.some(o => String(o.numero) === String(b.numero))) return res.status(409).json({ error: 'ese numero ya existe' })
    const nuevo = { ...b, id: b.id || Date.now().toString(), numero: String(b.numero) }
    lista.push(nuevo); await setData(K, lista)
    return res.status(200).json(nuevo)
  }
  if (req.method === 'PUT') {
    const lista = await getData(K), i = lista.findIndex(o => o.id === req.query.id)
    if (i < 0) return res.status(404).json({ error: 'no existe' })
    lista[i] = { ...lista[i], ...(req.body || {}), id: lista[i].id }
    await setData(K, lista)
    return res.status(200).json(lista[i])
  }
  if (req.method === 'DELETE') {
    const lista = await getData(K)
    await setData(K, lista.filter(o => o.id !== req.query.id))
    return res.status(200).json({ ok: true })
  }
  res.status(405).end()
}
