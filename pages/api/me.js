export default function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  res.status(200).json({ rol: req.headers['x-rol'] === 'view' ? 'view' : 'admin' })
}
