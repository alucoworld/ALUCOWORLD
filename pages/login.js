import { useState } from 'react'

export default function Login() {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const entrar = async e => {
    e.preventDefault(); setBusy(true); setMsg('')
    try {
      const r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password, code }) })
      const d = await r.json().catch(() => ({}))
      if (r.ok) { window.location.href = '/'; return }
      setMsg(d.error || 'No se pudo ingresar.')
    } catch { setMsg('Sin conexión. Probá de nuevo.') }
    setBusy(false)
  }
  const inp = { width: '100%', padding: 12, fontSize: 16, border: '1px solid #ccd', borderRadius: 8, marginBottom: 12, boxSizing: 'border-box' }
  return (
    <div style={{ minHeight: '100vh', background: '#171c7e', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: 'system-ui, sans-serif' }}>
      <form onSubmit={entrar} style={{ background: '#fff', borderRadius: 14, padding: 24, width: '100%', maxWidth: 340 }}>
        <div style={{ fontWeight: 800, fontSize: 20, color: '#171c7e', marginBottom: 16 }}>ALUCOWORLD</div>
        <input style={inp} type="password" placeholder="Contraseña" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
        <input style={inp} type="text" inputMode="numeric" placeholder="Código de verificación (solo administrador)" autoComplete="one-time-code" maxLength={7} value={code} onChange={e => setCode(e.target.value)} />
        {msg && <div style={{ color: '#a32d2d', fontSize: 13, marginBottom: 10 }}>{msg}</div>}
        <button disabled={busy || !password} style={{ width: '100%', padding: 12, fontSize: 16, background: '#171c7e', color: '#fff', border: 0, borderRadius: 8 }}>{busy ? 'Ingresando…' : 'Ingresar'}</button>
      </form>
    </div>
  )
}
