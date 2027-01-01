import { getData, setData } from '../../lib/data'

// Movimientos manuales de la cuenta corriente con Alejandro (pagos, cobros, ajustes, pendientes).
// Las placas que se le venden (fac SB-ALEJANDR-*) y su mano de obra (obras Alejandro) salen solas de las ventas.
export default async function handler(req, res) {
  if (req.method === 'GET') return res.status(200).json(await getData('cuenta-alejandro'))
  if (req.method === 'POST') {
    const lista = await getData('cuenta-alejandro')
    const b = req.body || {}
    const nuevo = { id: b.id || Date.now().toString(), fecha: b.fecha, tipo: b.tipo, monto: parseFloat(b.monto) || 0, medio: b.medio || '', obs: b.obs || '' }
    lista.push(nuevo)
    await setData('cuenta-alejandro', lista)
    return res.status(200).json(nuevo)
  }
  if (req.method === 'DELETE') {
    const lista = await getData('cuenta-alejandro')
    await setData('cuenta-alejandro', lista.filter(m => m.id !== req.query.id))
    return res.status(200).json({ ok: true })
  }
  res.status(405).end()
}
