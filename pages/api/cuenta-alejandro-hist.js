import hist from '../../lib/ale_historico.json'

// Historico de la cuenta con Alejandro (Excel "Cta Ale Nueva", 2021-2026): [fecha yymmdd, detalle, deuda, pago]
export default function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end()
  res.status(200).json(hist)
}
