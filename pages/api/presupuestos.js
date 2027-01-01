import { getData, setData } from '../../lib/data'

// Presupuestos de placas: se arman en la app, se mandan en PDF y se les hace seguimiento (ENVIADO / GANADO / PERDIDO).
export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json(await getData('presupuestos'))
  if (req.method === 'POST') {
    const lista = await getData('presupuestos')
    const b = req.body || {}
    const pre = b.tipo === 'OBRA' ? 'PO-' : 'PP-'
    const nums = lista.filter(p => String(p.numero).startsWith(pre)).map(p => parseInt(String(p.numero).replace(/\D/g, ''), 10)).filter(n => !isNaN(n))
    const numero = b.numero || pre + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(4, '0')
    const nuevo = { ...b, id: b.id || Date.now().toString(), numero }
    lista.push(nuevo)
    await setData('presupuestos', lista)
    return res.status(200).json(nuevo)
  }
  if (req.method === 'PUT') {
    const lista = await getData('presupuestos')
    const i = lista.findIndex(p => p.id === req.query.id)
    if (i < 0) return res.status(404).json({ error: 'no existe' })
    lista[i] = { ...lista[i], ...(req.body || {}), id: lista[i].id }
    await setData('presupuestos', lista)
    return res.status(200).json(lista[i])
  }
  if (req.method === 'DELETE') {
    const lista = await getData('presupuestos')
    await setData('presupuestos', lista.filter(p => p.id !== req.query.id))
    return res.status(200).json({ ok: true })
  }
  res.status(405).end()
}
