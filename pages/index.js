import { useState, useEffect, useCallback } from 'react'
import { getCached, setCached, enqueue, flushQueue } from '../lib/offline'

// Stock fisico real segun el Excel (solapa Andion) al STOCK_FECHA. Solo los despachos posteriores a esa fecha se descuentan.
const STOCK_FECHA = "2026-12-02"
const COMBOS_BASE = [
  ["1006015+1008024","ACM Blanco + Naranja",21],
  ["1006015-1008009","ACM Blanco - Azul",13],
  ["1006015-1008008","ACM Blanco - Verde",86],
  ["1006015-1008011","ACM Blanco - Amarillo",0],
  ["1006015-1006042","ACM Blanco - Oak",2],
  ["1006015-1006017","ACM Blanco - Bronze",27],
  ["1006015-201235","ACM Blanco - Madera Clara",151],
  ["1008002-1006001","ACM Silver - Grafito",2],
  ["1008002-1008014","ACM Silver - Negro",196],
  ["1008002-1008030","ACM Silver - Brush",0],
  ["1008001-1008011","ACM Silver - Amarillo",85],
  ["1008014-1008030","ACM Negro - Brush",96],
  ["1008014-1006017","ACM Negro - Bronze",0],
  ["1008014-1008006","ACM Negro - Oro",0],
  ["1008014-1008007","ACM Negro - Rojo",0],
  ["1008014-1008033","Black + Mirror",88],
] // total 767 (base planilla Andion; las salidas se descuentan desde STOCK_FECHA)
// Ingresos de contenedores posteriores a STOCK_FECHA (se suman al stock inicial)
const INGRESOS = [
  { fecha: '2026-12-28', cont: 'T30', combo: '1008002-1006001', cant: 230 },
  { fecha: '2026-12-28', cont: 'T30', combo: '1008002-1008014', cant: 180 },
  { fecha: '2026-12-28', cont: 'T30', combo: '1006015-1008009', cant: 90 },
  { fecha: '2026-12-28', cont: 'T30', combo: '1006015+1008024', cant: 90 },
  { fecha: '2026-12-29', cont: 'T31', combo: '1008002-1008014', cant: 200 },
  { fecha: '2026-12-29', cont: 'T31', combo: '1008002-1006001', cant: 180 },
  { fecha: '2026-12-29', cont: 'T31', combo: '1006015-1008009', cant: 120 },
  { fecha: '2026-12-29', cont: 'T31', combo: '1008014-1008007', cant: 90 },
]
const ingDe = cod => INGRESOS.filter(i => i.combo === cod).reduce((a, i) => a + i.cant, 0)
const ingDespues = (cod, fecha) => INGRESOS.filter(i => i.combo === cod && i.fecha > fecha).reduce((a, i) => a + i.cant, 0)
const COMBOS = COMBOS_BASE.map(c => [c[0], c[1], c[2] + ingDe(c[0])])
const COLORES = ["Blanco","Naranja","Madera Clara","Azul","Verde","Amarillo","Oak","Bronze","Silver","Grafito","Negro","Brush","Silver Mate","Oro","Rojo","Mirror"]
const TABS = ["Ventas","+ Nueva","Cobros","Stock","Despacho","Clientes","Socios","Estadísticas","Importar","Dashboard","Obras"]
const ORDEN_TABS = [9,0,1,10,2,3,4,5,6,7,8]

const fmt = n => '$' + Math.round(n || 0).toLocaleString('es-AR')
const hoy = () => new Date().toISOString().split('T')[0]
const sivaDe = v => (v.placas || 0) + (v.meca || 0) + (v.otros || 0) + (v.flete || 0)
// Las ventas Stand By (N° que empieza con SB-) son sin factura: no llevan IVA
const sinIva = v => v.sinIva === true || String(v.fac || '').toUpperCase().startsWith('SB-')
const ivaDe = v => sinIva(v) ? 0 : sivaDe(v) * .21
const civaDe = v => sivaDe(v) + ivaDe(v)
const salio = v => !!v.entrega
// Orden: fecha mas reciente primero; dentro del dia, numero de factura mayor primero (las sin factura SB- al final del dia)
const fmtF = f => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(f || ''); return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : (f || '') }
const facNum = v => /^\d/.test(String(v.fac)) ? parseInt(v.fac, 10) : -1
const porFechaFac = (a, b) => (b.fecha || '').localeCompare(a.fecha || '') || facNum(b) - facNum(a) || String(b.fac).localeCompare(String(a.fac))
const cuentaStock = v => salio(v) && v.entrega > STOCK_FECHA
const sumLineas = (vs, eg) => vs.forEach(v => v.lineas?.forEach(l => { if (l.combo) eg[l.combo] = (eg[l.combo] || 0) + (parseFloat(l.cant) || 0) }))
const cobPara = (fac, cobros) => cobros.filter(c => c.fac === fac).reduce((s, c) => s + (parseFloat(c.monto) || 0), 0)

// Modo solo lectura (acceso de la oficina): el servidor bloquea todo lo que no sea leer; aca solo avisamos
let SOLO_LECTURA = false
const bloqueado = () => { if (SOLO_LECTURA) { alert('Acceso de solo lectura: no se puede cargar, editar ni borrar.'); window.location.reload(); return true } return false }

async function apiGet(path, fallback = []) {
  try {
    const r = await fetch(path)
    if (!r.ok) throw new Error()
    const data = await r.json()
    setCached(path, data)
    return data
  } catch {
    return getCached(path) || fallback
  }
}

async function apiPost(path, body, optimistic) {
  if (bloqueado()) return body
  const current = getCached(path) || []
  const item = { ...body, id: body.id || Date.now().toString() }
  if (optimistic) setCached(path, [...current, item])
  try {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(item) })
    const saved = await r.json()
    return saved
  } catch {
    enqueue({ url: path, method: 'POST', body: item })
    return item
  }
}

async function apiDelete(path, id, cacheKey) {
  if (bloqueado()) return
  const current = getCached(cacheKey) || []
  setCached(cacheKey, current.filter(i => i.id !== id))
  try {
    await fetch(`${path}?id=${id}`, { method: 'DELETE' })
  } catch {
    enqueue({ url: `${path}?id=${id}`, method: 'DELETE' })
  }
}

async function apiPut(path, id, body, cacheKey) {
  if (bloqueado()) return
  const current = getCached(cacheKey) || []
  setCached(cacheKey, current.map(i => i.id === id ? { ...i, ...body } : i))
  try {
    await fetch(`${path}?id=${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  } catch {
    enqueue({ url: `${path}?id=${id}`, method: 'PUT', body })
  }
}

export default function App() {
  const [tab, setTab] = useState(9)
  const [ventas, setVentas] = useState([])
  const [cobros, setCobros] = useState([])
  const [online, setOnline] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [soloLectura, setSoloLectura] = useState(false)

  const load = useCallback(async () => {
    setSyncing(true)
    const [v, c] = await Promise.all([apiGet('/api/ventas'), apiGet('/api/cobros')])
    setVentas(v); setCobros(c)
    setSyncing(false)
  }, [])

  useEffect(() => {
    fetch('/api/me', { cache: 'no-store' }).then(r => r.json()).then(d => { if (d && d.rol === 'view') { SOLO_LECTURA = true; setSoloLectura(true); setTab(t => (t === 1 || t === 8) ? 9 : t) } }).catch(() => {})
    load()
    const onOnline = () => { setOnline(true); load() }
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    // Deslizar hacia abajo desde el tope de la pantalla = actualizar
    let y0 = null
    const onTS = e => { y0 = window.scrollY <= 0 ? e.touches[0].clientY : null }
    const onTE = e => { if (y0 !== null && e.changedTouches[0].clientY - y0 > 90) load(); y0 = null }
    document.addEventListener('touchstart', onTS, { passive: true })
    document.addEventListener('touchend', onTE, { passive: true })
    window.addEventListener('offline', onOffline)
    setOnline(navigator.onLine)
    return () => { window.removeEventListener('online', onOnline); window.removeEventListener('offline', onOffline); document.removeEventListener('visibilitychange', onVisible); document.removeEventListener('touchstart', onTS); document.removeEventListener('touchend', onTE) }
  }, [load])

  const addVenta = async (v, quedarse) => {
    const nueva = await apiPost('/api/ventas', v, true)
    setVentas(prev => prev.find(x => x.id === nueva.id) ? prev : [...prev, nueva])
    if (!quedarse) setTab(0)
  }
  const deleteVenta = async id => {
    if (!confirm('¿Borrar esta venta?')) return
    await apiDelete('/api/ventas', id, '/api/ventas')
    setVentas(prev => prev.filter(v => v.id !== id))
  }
  const updateVenta = async (id, changes) => {
    await apiPut('/api/ventas', id, changes, '/api/ventas')
    setVentas(prev => prev.map(v => v.id === id ? { ...v, ...changes } : v))
  }
  const addCobro = async c => {
    const nuevo = await apiPost('/api/cobros', c, true)
    setCobros(prev => prev.find(x => x.id === nuevo.id) ? prev : [...prev, nuevo])
  }
  const deleteCobro = async id => {
    if (!confirm('¿Borrar este cobro?')) return
    await apiDelete('/api/cobros', id, '/api/cobros')
    setCobros(prev => prev.filter(c => c.id !== id))
  }

  return (
    <div style={S.app}>
      <div style={S.header}>
        <img src="/logo-blanco.png" alt="ALUCOWORLD" style={{ height: 40, display: 'block' }} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <button onClick={load} disabled={syncing} title="Actualizar datos" style={{ background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.35)', color: '#fff', borderRadius: 8, padding: '5px 10px', fontSize: 13, cursor: 'pointer' }}>{syncing ? '⟳ Actualizando…' : '⟳ Actualizar'}</button>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: online ? '#4ade80' : '#f87171', display: 'inline-block' }} />
          <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)' }}>{online ? 'online' : 'offline'}</span>
        </div>
      </div>
      {soloLectura && <div style={{ background: '#fff3cd', color: '#7a5b00', fontSize: 13, textAlign: 'center', padding: '6px 10px', borderBottom: '1px solid #f0dc9a' }}>👁 Acceso de solo lectura: podés ver todo, pero no cargar ni modificar.</div>}
      <div style={S.tabs}>
        {ORDEN_TABS.filter(i => !(soloLectura && (i === 1 || i === 8))).map(i => [TABS[i], i]).map(([t, i]) => (
          <button key={i} onClick={() => setTab(i)} style={{ ...S.tab, ...(tab === i ? S.tabActive : {}) }}>{t}</button>
        ))}
      </div>
      <div style={S.content}>
        {tab === 10 && <TabObras ventas={ventas} cobros={cobros} onUpdate={updateVenta} />}
        {tab === 9 && <TabDashboard ventas={ventas} cobros={cobros} irA={setTab} />}
        {tab === 0 && <TabVentas ventas={ventas} cobros={cobros} onDelete={deleteVenta} onUpdate={updateVenta} />}
        {tab === 1 && <TabNueva onSave={addVenta} onCancel={() => setTab(0)} />}
        {tab === 2 && <TabCobros cobros={cobros} ventas={ventas} onAdd={addCobro} onDelete={deleteCobro} />}
        {tab === 3 && <TabStock ventas={ventas} />}
        {tab === 4 && <TabDespacho ventas={ventas} />}
        {tab === 5 && <TabClientes ventas={ventas} cobros={cobros} />}
        {tab === 6 && <TabSocios ventas={ventas} onUpdate={updateVenta} />}
        {tab === 7 && <EstadisticasLink />}
        {tab === 8 && <TabImportar ventas={ventas} onVenta={v => addVenta(v, true)} onCobro={addCobro} onUpdate={updateVenta} />}
      </div>
    </div>
  )
}

const COLOR_PLACA = { 'Madera Clara': '#D9B88F', 'Mirror': '#2b2b55', 'Grafito': '#4b4b4b', 'Bronze': '#C8A165', 'Azul': '#2563B8', 'Brush': '#8392a5', 'Rojo': '#C0392B', 'Verde': '#27AE60', 'Oak': '#8B6B14', 'Amarillo': '#E5B800', 'Naranja': '#E67E22', 'Negro': '#333', 'Oro': '#B8860B' }
const colorDe = d => { const k = Object.keys(COLOR_PLACA).find(k => d.includes(k)); return k ? COLOR_PLACA[k] : '#185FA5' }
const gananciaDe = v => v.modal === 'OBRA AGUSTIN' ? ((v.placas || 0) - (v.costo || 0)) * 0.5 : (v.placas || 0) + (v.meca || 0) - (v.costo || 0) - (v.alfredo || 0) - (v.moAlej || 0)

function BarrasH({ datos, unidad = 'pl.', formato }) {
  const max = Math.max(1, ...datos.map(d => d.valor))
  if (!datos.length) return <div style={{ color: '#888', fontSize: 13, padding: 8 }}>Sin datos todavía.</div>
  return (
    <div>
      {datos.map(d => (
        <div key={d.label} style={{ display: 'grid', gridTemplateColumns: '130px 1fr 92px', alignItems: 'center', gap: 8, margin: '5px 0' }}>
          <div style={{ fontSize: 12, color: '#444', textAlign: 'right', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.label}</div>
          <div style={{ background: '#f1f1f1', borderRadius: 4, height: 18 }}>
            <div style={{ width: `${Math.max(2, d.valor / max * 100)}%`, height: '100%', background: d.color, borderRadius: 4, ...(d.valor < 0 ? { background: '#A32D2D' } : {}) }} />
          </div>
          <div style={{ fontSize: 12, fontWeight: 600 }}>{formato ? formato(d.valor) : `${d.valor} ${unidad}`}</div>
        </div>
      ))}
    </div>
  )
}

function TabDashboard({ ventas, cobros, irA }) {
  const ahora = new Date()
  const mesKey = `${ahora.getFullYear()}-${String(ahora.getMonth() + 1).padStart(2, '0')}`
  const mesTxt = ahora.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' })
  const delMes = ventas.filter(v => (v.fecha || '').startsWith(mesKey))
  const [per, setPer] = useState('mes')
  const anio = ahora.getFullYear(), qAct = Math.floor(ahora.getMonth() / 3) + 1
  const qRango = q => [`${anio}-${String((q - 1) * 3 + 1).padStart(2, '0')}`, `${anio}-${String(q * 3).padStart(2, '0')}`]
  const [desde, hasta] = per === 'mes' ? [mesKey, mesKey] : per === 'anio' ? [`${anio}-01`, `${anio}-12`] : qRango(per === 'trim' ? qAct : parseInt(per.slice(1)))
  const delPer = ventas.filter(v => { const m = (v.fecha || '').slice(0, 7); return m >= desde && m <= hasta })
  const perTxt = per === 'mes' ? mesTxt : per === 'anio' ? `año ${anio}` : `trimestre ${per === 'trim' ? qAct : per.slice(1)} de ${anio}`
  const fact = delMes.reduce((s, v) => s + sivaDe(v), 0)
  const gan = delMes.reduce((s, v) => s + gananciaDe(v), 0)
  const tC = ventas.reduce((s, v) => s + civaDe(v), 0)
  const tCob = cobros.reduce((s, c) => s + (parseFloat(c.monto) || 0), 0)
  const pendEntrega = ventas.filter(v => !salio(v))

  const eg = {}, pend = {}
  sumLineas(ventas.filter(cuentaStock), eg); sumLineas(ventas.filter(v => !salio(v)), pend)
  const stockRows = COMBOS.map(c => ({ desc: c[1], actual: c[2] - (eg[c[0]] || 0), disp: c[2] - (eg[c[0]] || 0) - (pend[c[0]] || 0) }))
  const stockTotal = stockRows.reduce((s, r) => s + r.actual, 0)
  const sinStock = stockRows.filter(r => r.actual <= 0).length
  const faltantes = stockRows.filter(r => r.disp < 0)

  const vend = {}
  delPer.forEach(v => {
    // se cuenta por COLOR vendido (lado pedido por el cliente); si la linea no tiene color, cae a la combinacion
    ;(v.lineas || []).forEach(l => { const d = l.color || (l.desc || COMBOS.find(c => c[0] === l.combo)?.[1] || l.combo || '').replace('ACM ', ''); vend[d] = (vend[d] || 0) + (parseFloat(l.cant) || 0) })
    ;(v.vendido || []).forEach(l => { vend[l.desc] = (vend[l.desc] || 0) + (parseFloat(l.cant) || 0) })
  })
  const datosVend = Object.entries(vend).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([label, valor]) => ({ label, valor, color: colorDe(label) }))
  const datosStock = stockRows.filter(r => r.actual > 0).sort((a, b) => b.actual - a.actual).map(r => ({ label: r.desc.replace('ACM ', ''), valor: r.actual, color: colorDe(r.desc) }))

  const porCliente = {}
  delMes.forEach(v => { porCliente[v.cliente] = (porCliente[v.cliente] || 0) + sivaDe(v) })
  const topCli = Object.entries(porCliente).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const maxCli = Math.max(1, ...topCli.map(c => c[1]))
  const ultimas = [...ventas].sort(porFechaFac).slice(0, 6)

  const kpis = [
    ['Facturado ' + mesTxt.split(' ')[0] + ' s/IVA', fmt(fact), `${delMes.length} ventas`, '#185FA5'],
    ['Ganancia estimada del mes', fmt(gan), fact ? Math.round(gan / fact * 100) + '% s/ventas' : '', gan >= 0 ? '#3B6D11' : '#A32D2D'],
    ['Saldo por cobrar', fmt(tC - tCob), `cobrado ${fmt(tCob)}`, '#A32D2D'],
    ['Stock en depósito', stockTotal + ' pl.', sinStock + ' colores sin stock', '#854F0B'],
    ['Pendientes de entrega', pendEntrega.length, 'ventas sin despachar', '#533AB7'],
  ]
  const card = { background: '#fff', border: '0.5px solid #e5e7eb', borderRadius: 12, padding: '14px 16px', marginBottom: 14 }
  return (
    <div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 10, marginBottom: 14 }}>
        {kpis.map(([l, v, sub, c]) => (
          <div key={l} style={{ ...card, marginBottom: 0, borderTop: `3px solid ${c}` }}>
            <div style={{ fontSize: 11, color: '#888', textTransform: 'uppercase', letterSpacing: .4 }}>{l}</div>
            <div style={{ fontSize: 22, fontWeight: 700, margin: '4px 0 2px' }}>{v}</div>
            <div style={{ fontSize: 12, color: c }}>{sub}</div>
          </div>
        ))}
      </div>
      {faltantes.length > 0 && (
        <div style={{ ...card, background: '#FCEBEB', borderColor: '#F7C1C1', color: '#791F1F', fontSize: 13 }}>
          ⚠ <b>Vendiste más de lo que tenés:</b> {faltantes.map(r => `${r.desc.replace('ACM ', '')} (faltan ${-r.disp})`).join(' · ')}
        </div>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 14 }}>
        <div style={card}><div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}><div style={S.cardTitle}>Placas vendidas por color · {perTxt}</div><select style={{ ...S.input, width: 'auto', padding: '3px 8px', fontSize: 12 }} value={per} onChange={e => setPer(e.target.value)}><option value="mes">Este mes</option><option value="trim">Este trimestre</option><option value="q1">1er trimestre (ene-mar)</option><option value="q2">2do trimestre (abr-jun)</option><option value="q3">3er trimestre (jul-sep)</option><option value="q4">4to trimestre (oct-dic)</option><option value="anio">Todo el año</option></select></div><BarrasH datos={datosVend} /></div>
        <div style={card}><div style={S.cardTitle}>Stock por color (en depósito)</div><BarrasH datos={datosStock} /><div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #eee', display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14 }}><span>TOTAL</span><span>{stockTotal} placas</span></div><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#854F0B', marginTop: 4 }}><span>Vendidas sin despachar</span><span>− {stockTotal - stockRows.reduce((a, r) => a + r.disp, 0)} placas</span></div><div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14, color: '#1E6B1E', marginTop: 4 }}><span>DISPONIBLE PARA VENDER</span><span>{stockRows.reduce((a, r) => a + r.disp, 0)} placas</span></div></div>
        <div style={card}>
          <div style={S.cardTitle}>Top clientes del mes (s/IVA)</div>
          <BarrasH datos={topCli.map(([label, v]) => ({ label, valor: Math.round(v), color: '#185FA5' }))} formato={fmt} />
          {!topCli.length && null}
        </div>
        <div style={card}>
          <div style={S.cardTitle}>Últimas ventas</div>
          {ultimas.map(v => (
            <div key={v.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '6px 0', borderBottom: '0.5px solid #eee', fontSize: 13 }}>
              <span>{fmtF(v.fecha)} · <b>{v.cliente}</b></span>
              <span style={{ whiteSpace: 'nowrap' }}>{fmt(sivaDe(v))} <EBadge e={estadoVisible(v, cobros)} /></span>
            </div>
          ))}
          {!ultimas.length && <div style={{ color: '#888', fontSize: 13 }}>Sin ventas todavía.</div>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button style={S.btnPrimary} onClick={() => irA(1)}>+ Nueva venta</button>
        <button style={S.btn} onClick={() => irA(8)}>Importar</button>
        <button style={S.btn} onClick={() => irA(3)}>Ver stock</button>
      </div>
    </div>
  )
}


function DespachoCelda({ v, onUpdate }) {
  const [abierto, setAbierto] = useState(false)
  const [fecha, setFecha] = useState(hoy())
  if (v.entrega) {
    return (
      <span style={{ fontSize: 12, whiteSpace: 'nowrap' }}>✓ <input type="date" style={{ ...S.input, width: 140, padding: '2px 6px', fontSize: 12 }} value={v.entrega} onChange={e => e.target.value && onUpdate(v.id, { entrega: e.target.value })} />{' '}
        <button style={{ ...S.btnSm, padding: '1px 6px' }} title="Deshacer despacho" onClick={() => confirm('¿Deshacer el despacho? Las placas vuelven al stock.') && onUpdate(v.id, { entrega: '' })}>↩</button></span>
    )
  }
  if (!abierto) return <button style={S.btnSm} onClick={() => { setFecha(hoy()); setAbierto(true) }}>Despachar</button>
  return (
    <span style={{ whiteSpace: 'nowrap' }}>
      <input type="date" style={{ ...S.input, width: 140, padding: '2px 6px', fontSize: 12 }} value={fecha} onChange={e => setFecha(e.target.value)} />{' '}
      <button style={{ ...S.btnSm, background: '#171D80', color: '#fff' }} onClick={() => { if (fecha) { onUpdate(v.id, { entrega: fecha }); setAbierto(false) } }}>OK</button>{' '}
      <button style={S.btnSm} onClick={() => setAbierto(false)}>✕</button>
    </span>
  )
}

const MESES_ES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre']
const mesLabel = k => k === 'todos' ? 'Todos' : `${MESES_ES[parseInt(k.slice(5, 7), 10) - 1] || k} ${k.slice(0, 4)}`

const placasDe = v => (v.lineas || []).reduce((a, l) => a + (Number(l.cant) || 0), 0)

function TabVentas({ ventas: todas, cobros: todosCobros, onDelete, onUpdate }) {
  const meses = [...new Set(todas.map(v => (v.fecha || '').slice(0, 7)).filter(Boolean))].sort().reverse()
  const [mes, setMes] = useState('')
  const sel = mes && (mes === 'todos' || meses.includes(mes)) ? mes : (meses[0] || 'todos')
  const ventas = (sel === 'todos' ? todas : todas.filter(v => (v.fecha || '').startsWith(sel))).slice().sort(porFechaFac)
  const facs = new Set(ventas.map(v => String(v.fac)))
  const cobros = sel === 'todos' ? todosCobros : todosCobros.filter(c => facs.has(String(c.fac)))
  const tS = ventas.reduce((s, v) => s + sivaDe(v), 0)
  const tC = ventas.reduce((s, v) => s + civaDe(v), 0)
  const tCob = cobros.reduce((s, c) => s + (parseFloat(c.monto) || 0), 0)
  const tSaldo = tC - tCob
  const tPl = ventas.reduce((s, v) => s + placasDe(v), 0)
  const plMes = m => todas.filter(v => (v.fecha || '').startsWith(m)).reduce((s, v) => s + placasDe(v), 0)
  const chip = (k, n) => (
    <button key={k} onClick={() => setMes(k)} style={{ padding: '6px 12px', borderRadius: 999, border: '1px solid ' + (sel === k ? '#171D80' : '#ccc'), background: sel === k ? '#171D80' : '#fff', color: sel === k ? '#fff' : '#333', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}>{mesLabel(k)} <span style={{ opacity: .7 }}>({n})</span></button>
  )
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 10 }}>
        {meses.map(m => chip(m, todas.filter(v => (v.fecha || '').startsWith(m)).length + ' · ' + plMes(m) + ' pl.'))}
        {chip('todos', todas.length + ' · ' + todas.reduce((s, v) => s + placasDe(v), 0) + ' pl.')}
      </div>
      <div style={S.metrics}>
        {[['Placas vendidas', tPl.toLocaleString('es-AR')], ['Total s/IVA', fmt(tS)], ['Total c/IVA', fmt(tC)], ['Cobrado', fmt(tCob)],
          ['Saldo pendiente', fmt(tSaldo), tSaldo > 0 ? '#A32D2D' : '#3B6D11']
        ].map(([l, v, c]) => (
          <div key={l} style={S.metric}><div style={S.metricLabel}>{l}</div><div style={{ ...S.metricVal, ...(c ? { color: c } : {}) }}>{v}</div></div>
        ))}
      </div>
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{['N° FAC','FECHA','CLIENTE','MODALIDAD','ESTADO','PLACAS','S/IVA','IVA 21%','C/IVA','COBRADO','SALDO','DESPACHO',''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
          <tbody>
            {!ventas.length && <tr><td colSpan={13} style={S.empty}>Sin ventas. Usá + Nueva.</td></tr>}
            {ventas.map((v, i) => {
              const s = sivaDe(v), c = civaDe(v), cob = cobPara(v.fac, cobros), saldo = c - cob
              return (
                <tr key={v.id} style={i % 2 ? { background: '#fafafa' } : {}}>
                  <td style={{ ...S.td, fontWeight: 600 }}>{v.fac}</td>
                  <td style={S.td}>{fmtF(v.fecha)}</td>
                  <td style={S.td}>{v.cliente}
                    {(v.otros > 0 || v.flete > 0 || v.concepto) && <div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>
                      {v.concepto || 'Placas'} {fmt(v.placas)}{v.otros > 0 && ` · Selladores y pistolas ${fmt(v.otros)}`}{v.flete > 0 && ` · Embalaje y flete ${fmt(v.flete)}`}
                    </div>}
                  </td>
                  <td style={S.td}><MBadge m={v.modal} /></td>
                  <td style={S.td}><EBadge e={estadoVisible(v, todosCobros)} /></td>
                  <td style={{ ...S.td, textAlign: 'center', fontWeight: 600 }}>{(() => { const n = (v.lineas || []).reduce((a, l) => a + (Number(l.cant) || 0), 0); return n || '–' })()}</td>
                  <td style={{ ...S.td, textAlign: 'right' }}>{fmt(s)}</td>
                  <td style={{ ...S.td, textAlign: 'right', color: '#854F0B' }}>{fmt(c - s)}</td>
                  <td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{fmt(c)}</td>
                  <td style={{ ...S.td, textAlign: 'right' }}>{fmt(cob)}</td>
                  <td style={{ ...S.td, textAlign: 'right', fontWeight: 600, color: Math.abs(saldo) < 1 ? '#3B6D11' : saldo > 0 ? '#A32D2D' : '#854F0B' }}>{fmt(saldo)}</td>
                  <td style={S.td}><DespachoCelda v={v} onUpdate={onUpdate} /></td>
                  <td style={S.td}><button style={S.btnDanger} onClick={() => onDelete(v.id)}>×</button></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TabNueva({ onSave, onCancel }) {
  const [f, sf] = useState({ fac: '', fecha: hoy(), cliente: '', modal: '', estado: 'COBRADO', entrega: '', obs: '' })
  const [lineas, setLineas] = useState([{ combo: '', cant: '', color: '' }])
  const [p, sp] = useState({ uni: '', cos: '', mec: '', alf: '', obra: '', mat: '', mo: '', otros: '', flete: '' })
  const set = (k, v) => sf(x => ({ ...x, [k]: v }))
  const setP = (k, v) => sp(x => ({ ...x, [k]: v }))
  const updL = (i, k, v) => setLineas(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l))

  const cant = lineas.reduce((s, l) => s + (parseFloat(l.cant) || 0), 0)
  let base = 0, gan = 0
  if (f.modal === 'PLACAS' || f.modal === 'PLACAS + MECANIZADO') {
    base = (parseFloat(p.uni) || 0) * cant + (parseFloat(p.mec) || 0)
    gan = ((parseFloat(p.uni) || 0) - (parseFloat(p.cos) || 0)) * cant + ((parseFloat(p.mec) || 0) - (parseFloat(p.alf) || 0))
  }
  if (f.modal === 'OBRA ALEJANDRO') { base = parseFloat(p.obra) || 0; gan = base - (parseFloat(p.mat) || 0) - (parseFloat(p.mo) || 0) }
  if (f.modal === 'OBRA AGUSTIN') { base = parseFloat(p.obra) || 0; gan = (base - (parseFloat(p.mat) || 0)) * 0.5 }

  const otros = parseFloat(p.otros) || 0
  const flete = parseFloat(p.flete) || 0
  base += otros + flete

  const handleSave = () => {
    if (!f.fac || !f.cliente || !f.modal) return alert('Completá N° factura, cliente y modalidad')
    const ls = lineas.filter(l => l.combo && parseFloat(l.cant) > 0).map(l => ({ ...l, desc: COMBOS.find(c => c[0] === l.combo)?.[1] || '' }))
    let placas = 0, meca = 0, costo = 0, alfredo = 0, moAlej = 0
    if (f.modal === 'PLACAS' || f.modal === 'PLACAS + MECANIZADO') { placas = (parseFloat(p.uni) || 0) * cant; costo = (parseFloat(p.cos) || 0) * cant }
    if (f.modal === 'PLACAS + MECANIZADO') { meca = parseFloat(p.mec) || 0; alfredo = parseFloat(p.alf) || 0 }
    if (f.modal === 'OBRA ALEJANDRO' || f.modal === 'OBRA AGUSTIN') { placas = parseFloat(p.obra) || 0; costo = parseFloat(p.mat) || 0 }
    if (f.modal === 'OBRA ALEJANDRO') moAlej = parseFloat(p.mo) || 0
    onSave({ ...f, placas, meca, costo, alfredo, moAlej, otros, flete, lineas: ls, pagadoSocio: 'PENDIENTE' })
  }

  return (
    <div style={S.card}>
      <div style={S.cardTitle}>Datos de la factura</div>
      <div style={S.formRow}>
        <FG l="N° Factura"><input style={S.input} value={f.fac} onChange={e => set('fac', e.target.value)} placeholder="00001-00000123" /></FG>
        <FG l="Fecha"><input type="date" style={S.input} value={f.fecha} onChange={e => set('fecha', e.target.value)} /></FG>
        <FG l="Cliente"><input style={S.input} value={f.cliente} onChange={e => set('cliente', e.target.value)} /></FG>
        <FG l="Modalidad">
          <select style={S.input} value={f.modal} onChange={e => set('modal', e.target.value)}>
            <option value="">— elegir —</option>
            <option value="PLACAS">Placas</option>
            <option value="PLACAS + MECANIZADO">Placas + Mecanizado (Alfredo)</option>
            <option value="OBRA ALEJANDRO">Obra — Alejandro</option>
            <option value="OBRA AGUSTIN">Obra — Agustín</option>
          </select>
        </FG>
        <FG l="Estado">
          <select style={S.input} value={f.estado} onChange={e => set('estado', e.target.value)}>
            <option value="PENDIENTE">Pendiente (sin cobrar ni entregar)</option>
            <option value="COBRADO">Cobrado</option>
            <option value="ENTREGADO">Entregado</option>
            <option value="PRE ENTREGA">Pre entrega (retiró una parte, faltan placas)</option>
            <option value="COBRADO+ENTREGADO">Cobrado + Entregado</option>
            <option value="COBRADO+PRE ENTREGA">Cobrado + Pre entrega (faltan placas)</option>
          </select>
        </FG>
        <FG l="Fecha entrega"><input type="date" style={S.input} value={f.entrega} onChange={e => set('entrega', e.target.value)} /></FG>
      </div>
      <div style={S.sep} />
      <div style={S.cardTitle}>Líneas de producto</div>
      <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.5fr auto', gap: 8, fontSize: 11, color: '#888', marginBottom: 6 }}>
        <span>Combinación (depósito)</span><span>Cant.</span><span>Color vendido (lado que ve el cliente)</span><span></span>
      </div>
      {lineas.map((l, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1.5fr auto', gap: 8, marginBottom: 6 }}>
          <select style={S.input} value={l.combo} onChange={e => updL(i, 'combo', e.target.value)}>
            <option value="">— combo —</option>
            {COMBOS.map(c => <option key={c[0]} value={c[0]}>{c[1]}</option>)}
          </select>
          <input type="number" style={S.input} value={l.cant} onChange={e => updL(i, 'cant', e.target.value)} placeholder="0" />
          <select style={S.input} value={l.color} onChange={e => updL(i, 'color', e.target.value)}>
            <option value="">— color —</option>
            {COLORES.map(c => <option key={c}>{c}</option>)}
          </select>
          <button style={S.btnDanger} onClick={() => setLineas(ls => ls.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      <button style={S.btnSm} onClick={() => setLineas(ls => [...ls, { combo: '', cant: '', color: '' }])}>+ Agregar color</button>

      {f.modal && <>
        <div style={S.sep} />
        <div style={S.cardTitle}>Precios</div>
        {(f.modal === 'PLACAS' || f.modal === 'PLACAS + MECANIZADO') && (
          <div style={S.formRow}>
            <FG l="Precio unitario s/IVA"><input type="number" style={S.input} value={p.uni} onChange={e => setP('uni', e.target.value)} placeholder="0" /></FG>
            <FG l="Costo unitario"><input type="number" style={S.input} value={p.cos} onChange={e => setP('cos', e.target.value)} placeholder="0" /></FG>
          </div>
        )}
        {f.modal === 'PLACAS + MECANIZADO' && (
          <div style={S.formRow}>
            <FG l="$ Mecanizado al cliente"><input type="number" style={S.input} value={p.mec} onChange={e => setP('mec', e.target.value)} placeholder="0" /></FG>
            <FG l="$ Pagado a Alfredo"><input type="number" style={S.input} value={p.alf} onChange={e => setP('alf', e.target.value)} placeholder="0" /></FG>
          </div>
        )}
        {(f.modal === 'OBRA ALEJANDRO' || f.modal === 'OBRA AGUSTIN') && (
          <div style={S.formRow}>
            <FG l="$ Total obra s/IVA"><input type="number" style={S.input} value={p.obra} onChange={e => setP('obra', e.target.value)} placeholder="0" /></FG>
            <FG l="$ Costo materiales"><input type="number" style={S.input} value={p.mat} onChange={e => setP('mat', e.target.value)} placeholder="0" /></FG>
            {f.modal === 'OBRA ALEJANDRO' && <FG l="$ M.O. Alejandro"><input type="number" style={S.input} value={p.mo} onChange={e => setP('mo', e.target.value)} placeholder="0" /></FG>}
          </div>
        )}
        <div style={S.formRow}>
          <FG l="$ Selladores y pistolas s/IVA (aparte, no suma a la ganancia)"><input type="number" style={S.input} value={p.otros} onChange={e => setP('otros', e.target.value)} placeholder="0" /></FG>
          <FG l="$ Embalaje y flete s/IVA (aparte, no suma a la ganancia)"><input type="number" style={S.input} value={p.flete} onChange={e => setP('flete', e.target.value)} placeholder="0" /></FG>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, background: '#f5f5f5', borderRadius: 8, padding: 12, marginTop: 8 }}>
          {[['Total s/IVA', fmt(base)], ['IVA 21%', fmt(String(f.fac).toUpperCase().startsWith('SB-') ? 0 : base * .21), '#854F0B'], ['Total c/IVA', fmt(String(f.fac).toUpperCase().startsWith('SB-') ? base : base * 1.21)], ['Ganancia neta', fmt(gan), gan >= 0 ? '#3B6D11' : '#A32D2D']].map(([l, v, c]) => (
            <div key={l} style={{ textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: '#888' }}>{l}</div>
              <div style={{ fontSize: 15, fontWeight: 600, color: c || 'inherit' }}>{v}</div>
            </div>
          ))}
        </div>
      </>}

      <div style={S.sep} />
      <FG l="Observaciones"><input style={S.input} value={f.obs} onChange={e => set('obs', e.target.value)} placeholder="Opcional" /></FG>
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
        <button style={S.btn} onClick={onCancel}>Cancelar</button>
        <button style={S.btnPrimary} onClick={handleSave}>Guardar venta</button>
      </div>
    </div>
  )
}

function TabImportar({ ventas, onVenta, onCobro, onUpdate }) {
  const [txt, setTxt] = useState('')
  const [msg, setMsg] = useState(null)
  const [busy, setBusy] = useState(false)

  const importar = async () => {
    setMsg(null)
    let data
    try { data = JSON.parse(txt) } catch { return setMsg({ ok: false, t: 'El texto no es válido. Pegalo completo, tal cual te lo pasó Claude.' }) }
    const items = Array.isArray(data) ? data : [data]
    if (!items.length) return setMsg({ ok: false, t: 'No hay nada para importar.' })
    const facs = new Set(ventas.map(v => String(v.fac)))
    const errores = [], ok = []
    for (const it of items) {
      if (it.tipo === 'venta') {
        if (!it.fac || !it.cliente) { errores.push('Venta sin N° de factura o cliente'); continue }
        if (facs.has(String(it.fac))) { errores.push(`Factura ${it.fac} ya estaba cargada, se salteó`); continue }
        const malos = (it.lineas || []).filter(l => !COMBOS.find(c => c[0] === l.combo))
        if (malos.length) { errores.push(`Factura ${it.fac}: color desconocido (${malos.map(l => l.combo).join(', ')})`); continue }
        const { tipo, ...v } = it
        const lineas = (v.lineas || []).map(l => ({ ...l, desc: COMBOS.find(c => c[0] === l.combo)[1] }))
        await onVenta({ fecha: hoy(), modal: 'PLACAS', estado: 'PENDIENTE', entrega: '', obs: '', placas: 0, meca: 0, costo: 0, alfredo: 0, moAlej: 0, otros: 0, flete: 0, pagadoSocio: 'PENDIENTE', ...v, lineas })
        facs.add(String(it.fac)); ok.push(`Venta ${it.fac} (${it.cliente})`)
      } else if (it.tipo === 'cobro') {
        if (!it.fac || !it.monto) { errores.push('Cobro sin factura o monto'); continue }
        const cliente = ventas.find(v => String(v.fac) === String(it.fac))?.cliente || it.cliente || ''
        const { tipo, ...c } = it
        const { cerrar, ...c2 } = c
        await onCobro({ fecha: hoy(), tipo: 'PARCIAL', medio: 'TRANSFERENCIA', ...c2, cliente })
        ok.push(`Cobro de ${fmt(parseFloat(it.monto))} a factura ${it.fac}`)
        if (cerrar) {
          const vta = ventas.find(v => String(v.fac) === String(it.fac))
          if (vta) { const est = vta.entrega ? 'COBRADO+ENTREGADO' : 'COBRADO'; await onUpdate(vta.id, { estado: est }); vta.estado = est; ok.push(`Factura ${it.fac} marcada ${est}`) }
        }
      } else if (it.tipo === 'entrega' || it.tipo === 'actualizar') {
        const vta = ventas.find(v => String(v.fac) === String(it.fac))
        if (!vta) { errores.push(`Factura ${it.fac} no encontrada`); continue }
        const cambios = it.tipo === 'entrega' ? { entrega: it.entrega, ...(it.lineas ? { lineas: it.lineas.map(l => ({ ...l, desc: (COMBOS.find(c => c[0] === l.combo) || [0, l.desc || ''])[1] })) } : {}) } : (it.cambios || {})
        if (it.tipo === 'entrega') { if (!it.entrega) { errores.push(`Entrega de ${it.fac} sin fecha`); continue }; cambios.estado = String(vta.estado || '').includes('COBRADO') ? 'COBRADO+ENTREGADO' : 'ENTREGADO' }
        if (!Object.keys(cambios).length) { errores.push(`Factura ${it.fac}: sin cambios`); continue }
        await onUpdate(vta.id, cambios)
        ok.push(it.tipo === 'entrega' ? `Entrega de ${it.fac} (${it.entrega})` : `Factura ${it.fac} actualizada`)
      } else errores.push('Item sin tipo (venta, cobro, entrega o actualizar)')
    }
    setMsg({ ok: !errores.length, t: [ok.length ? 'Cargado: ' + ok.join(' · ') : '', ...errores].filter(Boolean).join(' | ') })
    if (ok.length) setTxt('')
  }

  return (
    <div style={S.card}>
      <div style={S.cardTitle}>Importar ventas o cobros</div>
      <p style={{ fontSize: 13, color: '#666', margin: '0 0 10px' }}>Pegá acá el texto que te pasa Claude y tocá Importar.</p>
      <textarea style={{ ...S.input, width: '100%', minHeight: 220, fontFamily: 'monospace', fontSize: 12 }} value={txt} onChange={e => setTxt(e.target.value)} placeholder='[{"tipo":"venta", ...}]' />
      {msg && <div style={{ marginTop: 10, padding: 10, borderRadius: 8, fontSize: 13, background: msg.ok ? '#EAF3DE' : '#FCEBEB', color: msg.ok ? '#27500A' : '#791F1F' }}>{msg.t}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
        <button style={S.btnPrimary} disabled={busy || !txt.trim()} onClick={async () => { setBusy(true); await importar(); setBusy(false) }}>Importar</button>
      </div>
      <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid #eee' }}>
        <div style={S.cardTitle}>Backup</div>
        <p style={{ fontSize: 13, color: '#666', margin: '0 0 10px' }}>Se guarda una copia automática el 1° de cada mes. Acá podés bajar una copia cuando quieras.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <a href="/api/backup" style={{ padding: '8px 14px', background: '#171D80', color: '#fff', borderRadius: 8, fontSize: 13, textDecoration: 'none' }}>Descargar backup completo (JSON)</a>
          <a href="/api/backup?formato=csv&tabla=ventas" style={{ padding: '8px 14px', background: '#eee', color: '#171D80', borderRadius: 8, fontSize: 13, textDecoration: 'none' }}>Ventas (Excel/CSV)</a>
          <a href="/api/backup?formato=csv&tabla=cobros" style={{ padding: '8px 14px', background: '#eee', color: '#171D80', borderRadius: 8, fontSize: 13, textDecoration: 'none' }}>Cobros (Excel/CSV)</a>
        </div>
      </div>
      <AccesoClaude />
    </div>
  )
}

function AccesoClaude() {
  const [url, setUrl] = useState('')
  const [msg, setMsg] = useState('')
  const generar = async () => { setMsg(''); try { const r = await fetch('/api/acceso-claude', { method: 'POST' }); const d = await r.json(); if (r.ok) setUrl(d.url); else setMsg(d.error || 'No se pudo generar') } catch { setMsg('Sin conexión') } }
  const revocar = async () => { try { await fetch('/api/acceso-claude', { method: 'DELETE' }); setUrl(''); setMsg('Acceso revocado.') } catch { setMsg('Sin conexión') } }
  const copiar = async () => { try { await navigator.clipboard.writeText(url); setMsg('Link copiado.') } catch { setMsg('Mantené apretado el link para copiarlo.') } }
  return (
    <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid #eee' }}>
      <div style={S.cardTitle}>Acceso para Claude</div>
      <p style={{ fontSize: 13, color: '#666', margin: '0 0 10px' }}>Genera un link que dura 30 días para que Claude pueda cargar y consultar datos sin tu clave. Pegalo en el chat. Generar uno nuevo anula el anterior.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button style={S.btnPrimary} onClick={generar}>Generar link (30 días)</button>
        <button style={{ padding: '8px 14px', background: '#FCEBEB', color: '#791F1F', border: 0, borderRadius: 8, fontSize: 13 }} onClick={revocar}>Revocar acceso</button>
      </div>
      {url && <div style={{ marginTop: 10 }}><input readOnly value={url} onFocus={e => e.target.select()} style={{ width: '100%', boxSizing: 'border-box', padding: 10, fontSize: 12, border: '1px solid #ccd', borderRadius: 8 }} /><button style={{ ...S.btnPrimary, marginTop: 8 }} onClick={copiar}>Copiar link</button></div>}
      {msg && <div style={{ marginTop: 8, fontSize: 13, color: '#27500A' }}>{msg}</div>}
    </div>
  )
}

function TabCobros({ cobros, ventas, onAdd, onDelete }) {
  const [f, sf] = useState({ fac: '', fecha: hoy(), monto: '', tipo: 'ADELANTO', medio: 'TRANSFERENCIA' })
  const set = (k, v) => sf(x => ({ ...x, [k]: v }))
  const clienteAuto = ventas.find(v => v.fac === f.fac)?.cliente || ''
  const handleAdd = () => {
    if (!f.fac || !f.monto) return alert('Completá N° factura y monto')
    onAdd({ ...f, cliente: clienteAuto })
    sf({ fac: '', fecha: hoy(), monto: '', tipo: 'ADELANTO', medio: 'TRANSFERENCIA' })
  }
  const caja = cobros.filter(c => c.medio === 'CAJA DEPOSITO')
  const cajaTotal = caja.reduce((a, c) => a + (parseFloat(c.monto) || 0), 0)
  return (
    <div>
      {caja.length > 0 && (
        <div style={{ ...S.card, borderLeft: '4px solid #e0a100', background: '#fffaf0' }}>
          <div style={S.cardTitle}>Caja depósito: efectivo para retirar</div>
          <div style={{ fontSize: 22, fontWeight: 700, color: '#7a5b00' }}>{fmt(cajaTotal)}</div>
          <div style={{ fontSize: 12, color: '#666', marginTop: 6 }}>{caja.map(c => `${c.cliente || c.fac} ${fmt(c.monto)} (${fmtF(c.fecha)})`).join(' · ')}</div>
        </div>
      )}
      <div style={S.card}>
        <div style={S.cardTitle}>Registrar cobro</div>
        <div style={S.formRow}>
          <FG l="N° Factura"><input style={S.input} value={f.fac} onChange={e => set('fac', e.target.value)} /></FG>
          <FG l="Cliente (auto)"><input style={{ ...S.input, color: '#888' }} value={clienteAuto} readOnly /></FG>
          <FG l="Fecha"><input type="date" style={S.input} value={f.fecha} onChange={e => set('fecha', e.target.value)} /></FG>
          <FG l="Monto"><input type="number" style={S.input} value={f.monto} onChange={e => set('monto', e.target.value)} placeholder="0" /></FG>
          <FG l="Tipo"><select style={S.input} value={f.tipo} onChange={e => set('tipo', e.target.value)}><option>ADELANTO</option><option>PARCIAL</option><option>SALDO FINAL</option></select></FG>
          <FG l="Medio"><select style={S.input} value={f.medio} onChange={e => set('medio', e.target.value)}><option>TRANSFERENCIA</option><option>EFECTIVO</option><option value="CAJA DEPOSITO">CAJA DEPÓSITO (efectivo cobrado en el depósito)</option><option>ECHEQ</option><option>CHEQUE</option><option>RETENCION</option><option>OTRO</option></select></FG>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button style={S.btnPrimary} onClick={handleAdd}>Registrar cobro</button></div>
      </div>
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{['FECHA','N° FAC','CLIENTE','MONTO','TIPO','MEDIO',''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
          <tbody>
            {!cobros.length && <tr><td colSpan={7} style={S.empty}>Sin cobros.</td></tr>}
            {cobros.map((c, i) => (
              <tr key={c.id} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={S.td}>{fmtF(c.fecha)}</td><td style={S.td}>{c.fac}</td><td style={S.td}>{c.cliente}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{fmt(c.monto)}</td>
                <td style={S.td}><span style={S.badgeWarn}>{c.tipo}</span></td>
                <td style={S.td}>{c.medio === 'CAJA DEPOSITO' ? <span style={{ background: '#FFF1B8', color: '#7A5B00', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600 }}>CAJA DEPÓSITO</span> : c.medio}</td>
                <td style={S.td}><button style={S.btnDanger} onClick={() => onDelete(c.id)}>×</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function TabStock({ ventas }) {
  const eg = {}
  COMBOS.forEach(c => eg[c[0]] = 0)
  sumLineas(ventas.filter(cuentaStock), eg)
  const pend = {}
  sumLineas(ventas.filter(v => !salio(v)), pend)
  const barras = COMBOS.map(c => ({ label: c[1].replace('ACM ', ''), valor: c[2] - (eg[c[0]] || 0), color: colorDe(c[1]) })).filter(r => r.valor > 0).sort((a, b) => b.valor - a.valor)
  const totalBarras = barras.reduce((a, r) => a + r.valor, 0)
  return (
    <div>
    <div style={{ background: '#fff', border: '1px solid #eee', borderRadius: 10, padding: 16, marginBottom: 14 }}>
      <div style={S.cardTitle}>Stock por color (en depósito)</div>
      <BarrasH datos={barras} />
      <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid #eee', display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14 }}><span>TOTAL</span><span>{totalBarras} placas</span></div><div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: '#854F0B', marginTop: 4 }}><span>Vendidas sin despachar</span><span>− {COMBOS.reduce((a, c) => a + (pend[c[0]] || 0), 0)} placas</span></div><div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 14, color: '#1E6B1E', marginTop: 4 }}><span>DISPONIBLE PARA VENDER</span><span>{COMBOS.reduce((a, c) => a + (c[2] - (eg[c[0]] || 0) - (pend[c[0]] || 0)), 0)} placas</span></div>
    </div>
    <div style={S.tableWrap}>
      <table style={S.table}>
        <thead><tr>{['CÓDIGO','DESCRIPCIÓN','INICIAL','SALIERON','EN DEPÓSITO','VENDIDAS SIN DESPACHAR','DISPONIBLE',''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
        <tbody>
          {COMBOS.map((c, i) => {
            const actual = c[2] - (eg[c[0]] || 0)
            const disp = actual - (pend[c[0]] || 0)
            return (
              <tr key={c[0]} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={{ ...S.td, fontSize: 11, color: '#888' }}>{c[0]}</td>
                <td style={S.td}>{c[1]}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{c[2]}</td>
                <td style={{ ...S.td, textAlign: 'right', color: '#A32D2D' }}>{eg[c[0]] || 0}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{actual}</td>
                <td style={{ ...S.td, textAlign: 'right', color: '#854F0B' }}>{pend[c[0]] || 0}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600, color: disp < 0 ? '#A32D2D' : 'inherit' }}>{disp}</td>
                <td style={S.td}>{disp < 0 ? <span style={{ color: '#A32D2D', fontWeight: 600 }}>⚠ faltan {-disp}</span> : disp < 20 && <span style={{ color: '#A32D2D', fontWeight: 600 }}>⚠ bajo</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
    </div>
  )
}

function TabDespacho({ ventas }) {
  const [fecha, setFecha] = useState(hoy())
  const egTotal = {}; COMBOS.forEach(c => egTotal[c[0]] = 0)
  sumLineas(ventas.filter(cuentaStock), egTotal)
  const egDia = {}; COMBOS.forEach(c => egDia[c[0]] = 0)
  ventas.filter(v => v.entrega === fecha).forEach(v => v.lineas?.forEach(l => { if (l.combo) egDia[l.combo] = (egDia[l.combo] || 0) + (parseFloat(l.cant) || 0) }))
  const totalDia = Object.values(egDia).reduce((s, n) => s + n, 0)
  const ingDia = {}; COMBOS.forEach(c => ingDia[c[0]] = INGRESOS.filter(i => i.combo === c[0] && i.fecha === fecha).reduce((a, i) => a + i.cant, 0))
  const totalIng = Object.values(ingDia).reduce((s, n) => s + n, 0)
  const contDia = [...new Set(INGRESOS.filter(i => i.fecha === fecha).map(i => i.cont).filter(Boolean))].join(' + ')
  const totalStock = COMBOS.reduce((s, c) => s + (c[2] - (egTotal[c[0]] || 0)), 0)
  const fechaFmt = fecha ? new Date(fecha + 'T12:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : ''

  const diaTxt = fecha ? new Date(fecha + 'T12:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: '2-digit', month: '2-digit' }) : ''
  const textoMail = totalIng > 0 ? `Buen día, Silvana.\n\nEl día ${diaTxt} ingresó el contenedor${contDia ? ' ' + contDia : ''} (${totalIng} placas)${totalDia > 0 ? ' y retiramos lo adjunto' : ''}, quedando el stock adjunto.` : `Buen día, Silvana.\n\nEl día ${diaTxt} retiramos lo adjunto, quedando.`
  const copiarMail = () => navigator.clipboard.writeText(textoMail).then(() => alert('Texto copiado. Pegalo en el mail a Silvana.')).catch(() => alert(textoMail))
  const imagen = async () => {
    const hasta = {}; COMBOS.forEach(c => hasta[c[0]] = 0)
    sumLineas(ventas.filter(v => cuentaStock(v) && v.entrega <= fecha), hasta)
    if (!totalDia && !totalIng) return alert('No hay ingresos ni egresos para esta fecha.')
    const W = 1100, H0 = 110, RH = 52, cols = totalIng > 0 ? [0, 220, 580, 720, 860, W] : [0, 250, 640, 800, W], H = H0 + RH * (COMBOS.length + 1) + 20
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H
    const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.fillRect(0, 0, W, H0)
    const tx = (t, x0, x1, y, font, col) => { g.font = font; g.fillStyle = col; g.textAlign = 'center'; t.split('\n').forEach((l, i) => g.fillText(l, (x0 + x1) / 2, y + i * 30)) }
    const F = 'Arial, Helvetica, sans-serif', f24 = 'bold 24px ' + F, f22 = '22px ' + F, f22b = 'bold 22px ' + F
    tx('CODIGO', cols[0], cols[1], 56, f24, '#fff'); tx('DESCRIPCION', cols[1], cols[2], 56, f24, '#fff'); tx('STOCK\nAndion', cols[2], cols[3], 42, f24, '#fff')
    const fe = fecha.split('-').reverse().join('-').replace(/-20(\d\d)$/, '-$1')
    if (totalIng > 0) { tx('Ingreso\n' + fe, cols[3], cols[4], 42, f24, '#7CFC9A'); tx('Egreso\n' + fe, cols[4], cols[5], 42, f24, '#fff') } else tx('Egreso\n' + fe, cols[3], cols[4], 42, f24, '#fff')
    const cE = totalIng > 0 ? 4 : 3
    let y = H0, tStock = 0
    COMBOS.forEach(c => {
      const eg = egDia[c[0]] || 0, st = c[2] - ingDespues(c[0], fecha) - (hasta[c[0]] || 0); tStock += st
      const ig = ingDia[c[0]] || 0
      if (eg) { g.fillStyle = '#fff0f0'; g.fillRect(0, y, W, RH) } else if (ig) { g.fillStyle = '#effaf1'; g.fillRect(0, y, W, RH) }
      g.fillStyle = '#000'; g.fillRect(0, y + RH - 1, W, 2)
      tx(c[0], cols[0], cols[1], y + 33, f22, '#000')
      g.textAlign = 'left'; g.font = f22b; g.fillStyle = '#000'; g.fillText(c[1], cols[1] + 8, y + 33)
      tx(String(st), cols[2], cols[3], y + 33, f22b, '#000')
      if (ig) tx('+' + ig, cols[3], cols[4], y + 33, f24, '#1B7A33')
      if (eg) tx('-' + eg, cols[cE], cols[cE + 1], y + 33, f24, '#C00000')
      y += RH
    })
    g.fillStyle = '#eee'; g.fillRect(0, y, W, RH); g.fillStyle = '#000'; g.textAlign = 'left'; g.font = f22b; g.fillText('STOCK TOTAL', 12, y + 33)
    tx(String(tStock), cols[2], cols[3], y + 33, f22b, '#000'); if (totalIng > 0) tx('+' + totalIng, cols[3], cols[4], y + 33, f24, '#1B7A33')
    if (totalDia > 0) tx('-' + totalDia, cols[cE], cols[cE + 1], y + 33, f24, '#C00000')
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'))
    const file = new File([blob], 'egreso_' + fecha + '.png', { type: 'image/png' })
    if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: textoMail }); return } catch { return } }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click()
  }

  const copiar = () => {
    const salidas = COMBOS.filter(c => egDia[c[0]] > 0), entradas = COMBOS.filter(c => ingDia[c[0]] > 0)
    if (!salidas.length && !entradas.length) return alert('No hay ingresos ni egresos para esta fecha.')
    let txt = `📦 DESPACHO ALUCOWORLD\n${fechaFmt}\n${'─'.repeat(32)}\n`
    entradas.forEach(c => { txt += `• INGRESO ${c[1]}: +${ingDia[c[0]]} placas (stock: ${c[2] - (egTotal[c[0]] || 0)})\n` })
    salidas.forEach(c => { txt += `• ${c[1]}: -${egDia[c[0]]} placas (stock: ${c[2] - (egTotal[c[0]] || 0)})\n` })
    txt += `${'─'.repeat(32)}\n${totalIng > 0 ? `Ingresaron: ${totalIng} placas\n` : ''}${totalDia > 0 ? `Despachadas: ${totalDia} placas` : ''}`
    navigator.clipboard.writeText(txt).then(() => alert('Copiado. Pegalo en WhatsApp.')).catch(() => alert(txt))
  }

  return (
    <div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 14, flexWrap: 'wrap' }}>
        <input type="date" style={{ ...S.input, width: 180 }} value={fecha} onChange={e => setFecha(e.target.value)} />
        <button style={S.btnPrimary} onClick={imagen}>Enviar imagen (WhatsApp / mail)</button>
        <button style={S.btnSm} onClick={copiarMail}>Copiar texto del mail (Silvana)</button>
        <button style={S.btnSm} onClick={copiar}>Copiar texto</button>
      </div>
      <div style={{ background: '#1F3864', color: '#fff', padding: '12px 16px', borderRadius: '8px 8px 0 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 13 }}>ALUCOWORLD — STOCK Y EGRESO DEL DÍA</div>
          <div style={{ fontSize: 11, opacity: 0.8, marginTop: 2, textTransform: 'capitalize' }}>{fechaFmt}</div>
        </div>
        <div style={{ textAlign: 'right' }}>
          {totalIng > 0 && <div style={{ fontSize: 11, opacity: 0.8 }}>Ingresaron: <b style={{ color: '#7CFC9A' }}>+{totalIng}</b></div>}
          <div style={{ fontSize: 11, opacity: 0.8 }}>Despachadas hoy</div>
          <div style={{ fontSize: 24, fontWeight: 700, color: totalDia > 0 ? '#ffcc44' : '#aaa' }}>{totalDia}</div>
        </div>
      </div>
      <div style={S.tableWrap}>
        <table style={{ ...S.table, borderTop: 'none' }}>
          <thead><tr>
            <th style={S.th}>CÓDIGO</th><th style={S.th}>DESCRIPCIÓN</th>
            <th style={{ ...S.th, textAlign: 'center' }}>STOCK ACTUAL</th>
            {totalIng > 0 && <th style={{ ...S.th, textAlign: 'center', background: '#1B7A33', color: '#fff' }}>INGRESO {fmtF(fecha)}{contDia ? ' (' + contDia + ')' : ''}</th>}
            <th style={{ ...S.th, textAlign: 'center', background: '#C00000', color: '#fff' }}>EGRESO {fmtF(fecha)}</th>
          </tr></thead>
          <tbody>
            {COMBOS.map((c, i) => {
              const actual = c[2] - (egTotal[c[0]] || 0), sal = egDia[c[0]] || 0
              return (
                <tr key={c[0]} style={i % 2 ? { background: '#f5f7fa' } : {}}>
                  <td style={{ ...S.td, fontSize: 11, color: '#555' }}>{c[0]}</td>
                  <td style={{ ...S.td, fontWeight: 500 }}>{c[1]}</td>
                  <td style={{ ...S.td, textAlign: 'center', fontWeight: 700, color: '#1F3864' }}>{actual}</td>
                  {totalIng > 0 && <td style={{ ...S.td, textAlign: 'center', fontWeight: 700, color: ingDia[c[0]] > 0 ? '#1B7A33' : '#ccc', background: ingDia[c[0]] > 0 ? '#effaf1' : 'inherit' }}>{ingDia[c[0]] > 0 ? `+${ingDia[c[0]]}` : '—'}</td>}
                  <td style={{ ...S.td, textAlign: 'center', fontWeight: 700, color: sal > 0 ? '#C00000' : '#ccc', background: sal > 0 ? '#fff0f0' : 'inherit' }}>{sal > 0 ? `-${sal}` : '—'}</td>
                </tr>
              )
            })}
            <tr style={{ background: '#1F3864' }}>
              <td colSpan={2} style={{ ...S.td, color: '#fff', fontWeight: 700 }}>STOCK TOTAL</td>
              <td style={{ ...S.td, textAlign: 'center', color: '#fff', fontWeight: 700 }}>{totalStock}</td>
              {totalIng > 0 && <td style={{ ...S.td, textAlign: 'center', color: '#fff', fontWeight: 700 }}>+{totalIng}</td>}
              <td style={{ ...S.td, textAlign: 'center', color: '#fff', fontWeight: 700 }}>{totalDia > 0 ? `-${totalDia}` : '—'}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ---------- Cuenta corriente con Alejandro (arranca 1/1/2027) ----------
const ALE_INICIO = '2027-01-01'
const aleMovs = (ventas, manual) => {
  const m = []
  ventas.forEach(v => {
    if ((v.fecha || '') < ALE_INICIO) return
    if (v.modal === 'OBRA ALEJANDRO' && v.moAlej > 0) m.push({ k: 'v' + v.id, fecha: v.fecha, txt: 'Mano de obra · ' + (v.cliente || '') + ' (fac ' + v.fac + ')', mas: v.moAlej, auto: true })
    if (/^SB-ALEJANDR/.test(String(v.fac))) m.push({ k: 'v' + v.id, fecha: v.fecha, txt: 'Placas · ' + (v.lineas || []).reduce((a, l) => a + (parseFloat(l.cant) || 0), 0) + ' u. (' + v.fac + ')', menos: v.placas, auto: true })
  })
  manual.filter(x => x.tipo !== 'PENDIENTE').forEach(x => {
    const med = x.medio ? ' · ' + x.medio.toLowerCase() : ''
    if (x.tipo === 'PAGO') m.push({ k: x.id, id: x.id, fecha: x.fecha, txt: 'Pago a Alejandro' + med + (x.obs ? ' · ' + x.obs : ''), menos: x.monto })
    else if (x.tipo === 'COBRO') m.push({ k: x.id, id: x.id, fecha: x.fecha, txt: 'Cobro de Alejandro' + med + (x.obs ? ' · ' + x.obs : ''), mas: x.monto })
    else m.push({ k: x.id, id: x.id, fecha: x.fecha, txt: 'Ajuste' + (x.obs ? ' · ' + x.obs : ''), mas: x.monto > 0 ? x.monto : 0, menos: x.monto < 0 ? -x.monto : 0 })
  })
  m.sort((a, b) => (a.fecha || '').localeCompare(b.fecha || '') || String(a.k).localeCompare(String(b.k)))
  let s = 0
  m.forEach(x => { s += (x.mas || 0) - (x.menos || 0); x.saldo = s })
  return { m, saldo: s }
}

async function pdfCuentaAlejandro(m, saldo, pend, desde) {
  const { jsPDF } = await import('jspdf')
  const d = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = 595, L = 40, R = W - 40
  const n = x => '$ ' + Math.round(x || 0).toLocaleString('es-AR')
  let y = 50
  d.setFont('helvetica', 'bold'); d.setFontSize(16); d.setTextColor(23, 29, 128)
  d.text('Cuenta corriente - Alejandro Marginet', L, y); y += 18
  d.setFont('helvetica', 'normal'); d.setFontSize(9); d.setTextColor(90)
  d.text('ACM Import S.R.L. (Alucoworld) · desde ' + (desde || '01/01/2027') + ' · emitido ' + fmtF(hoy()), L, y); y += 26
  d.setFontSize(12); d.setTextColor(0); d.setFont('helvetica', 'bold')
  const txt = saldo > 0 ? 'Saldo a favor de Alejandro: ' + n(saldo) : saldo < 0 ? 'Saldo a favor de Alucoworld: ' + n(-saldo) : 'Cuenta saldada: $ 0'
  d.text(txt, L, y); y += 16
  if (pend) { d.setFont('helvetica', 'normal'); d.setFontSize(9); d.setTextColor(90); d.text('Aparte (no incluido): ' + pend.map(p => p.obs + ' ' + n(p.monto)).join(' · '), L, y); y += 14 }
  y += 8
  const head = () => { d.setFillColor(23, 29, 128); d.rect(L, y - 11, R - L, 16, 'F'); d.setTextColor(255); d.setFont('helvetica', 'bold'); d.setFontSize(8.5); d.text('Fecha', L + 4, y); d.text('Detalle', L + 60, y); d.text('Suma', 380, y, { align: 'right' }); d.text('Resta', 455, y, { align: 'right' }); d.text('Saldo', R - 4, y, { align: 'right' }); y += 16 }
  head()
  d.setFont('helvetica', 'normal'); d.setTextColor(0)
  if (!m.length) { d.text('Sin movimientos todavia.', L + 4, y) }
  m.forEach((x, i) => {
    if (y > 790) { d.addPage(); y = 50; head(); d.setFont('helvetica', 'normal'); d.setTextColor(0) }
    if (i % 2) { d.setFillColor(245, 246, 250); d.rect(L, y - 10, R - L, 14, 'F') }
    d.setFontSize(8.5)
    d.text(fmtF(x.fecha), L + 4, y)
    d.text(d.splitTextToSize(x.txt, 270)[0], L + 60, y)
    if (x.mas) d.text(n(x.mas), 380, y, { align: 'right' })
    if (x.menos) d.text(n(x.menos), 455, y, { align: 'right' })
    d.text(n(x.saldo), R - 4, y, { align: 'right' })
    y += 14
  })
  d.setFontSize(8); d.setTextColor(120)
  d.text('Saldo positivo = Alucoworld le debe a Alejandro. Placas a USD 30/m2 sin IVA; fletes a cargo de Alucoworld.', L, Math.min(y + 16, 820))
  return d.output('blob')
}

function CuentaAlejandro({ ventas }) {
  const [manual, setManual] = useState(null)
  const [f, setF] = useState(null)
  const [hist, setHist] = useState(null)
  const [verHist, setVerHist] = useState(false)
  const cargar = () => apiGet('/api/cuenta-alejandro').then(setManual)
  const abrirHist = async () => { if (!hist) { const h = await apiGet('/api/cuenta-alejandro-hist'); let sd = 0; setHist(h.map((r, i) => { sd += r[2] - r[3]; return { k: 'h' + i, fecha: r[0] ? '20' + r[0].slice(0, 2) + '-' + r[0].slice(2, 4) + '-' + r[0].slice(4, 6) : '', txt: r[1] || '', mas: r[2], menos: r[3], saldo: sd } })) } setVerHist(v => !v) }
  useEffect(() => { cargar() }, [])
  if (!manual) return <div style={S.empty}>Cargando...</div>
  const { m, saldo } = aleMovs(ventas, manual)
  const pend = manual.filter(x => x.tipo === 'PENDIENTE')
  const guardar = async () => {
    const monto = parseFloat(String(f.monto).replace(',', '.'))
    if (!monto || !f.fecha) return alert('Falta fecha o monto')
    await apiPost('/api/cuenta-alejandro', { fecha: f.fecha, tipo: f.tipo, monto: f.tipo === 'AJUSTE' ? (f.signo === '-' ? -monto : monto) : monto, medio: f.tipo === 'AJUSTE' ? '' : f.medio, obs: f.obs }, false)
    setF(null); cargar()
  }
  const borrar = async id => { if (confirm('¿Borrar este movimiento?')) { await apiDelete('/api/cuenta-alejandro', id, '/api/cuenta-alejandro'); cargar() } }
  const compartirHist = async () => {
    const blob = await pdfCuentaAlejandro(hist, hist[hist.length - 1].saldo, null, '14/09/2021 (historial completo hasta 31/12/2026)')
    const file = new File([blob], 'Cuenta_Alejandro_historial.pdf', { type: 'application/pdf' })
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Historial Alejandro' }); return } } catch { return }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click()
  }
  const compartir = async () => {
    const blob = await pdfCuentaAlejandro(m, saldo, pend)
    const file = new File([blob], 'Cuenta_Alejandro_' + hoy() + '.pdf', { type: 'application/pdf' })
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Cuenta corriente Alejandro' }); return } } catch { return }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click()
  }
  const col = saldo > 0 ? '#A32D2D' : '#1E6B1E'
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        <div style={{ ...S.metric, flex: '1 1 220px' }}><div style={S.metricLabel}>{saldo > 0 ? 'Le debemos a Alejandro' : saldo < 0 ? 'Alejandro nos debe' : 'Cuenta saldada'}</div><div style={{ ...S.metricVal, color: col }}>{fmt(Math.abs(saldo))}</div><div style={{ fontSize: 11, color: '#888' }}>desde 01/01/27 · sin IVA</div></div>
        {pend.map(p => <div key={p.id} style={{ ...S.metric, flex: '1 1 220px', background: '#FFF1B8' }}><div style={S.metricLabel}>Pendiente aparte</div><div style={S.metricVal}>{fmt(p.monto)}</div><div style={{ fontSize: 11, color: '#7A5B00' }}>{p.obs}</div></div>)}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        <button style={{ ...S.btnSm, background: '#171D80', color: '#fff' }} onClick={() => setF({ tipo: 'PAGO', fecha: hoy(), monto: '', medio: 'TRANSFERENCIA', obs: '', signo: '+' })}>+ Pago a Alejandro</button>
        <button style={S.btnSm} onClick={() => setF({ tipo: 'COBRO', fecha: hoy(), monto: '', medio: 'TRANSFERENCIA', obs: '', signo: '+' })}>+ Cobro de Alejandro</button>
        <button style={S.btnSm} onClick={() => setF({ tipo: 'AJUSTE', fecha: hoy(), monto: '', medio: '', obs: '', signo: '+' })}>+ Ajuste</button>
        <button style={S.btnSm} onClick={compartir}>📄 Compartir PDF</button>
        <button style={S.btnSm} onClick={abrirHist}>{verHist ? 'Ocultar historial ▲' : 'Historial 2021-2026 ▼'}</button>
      </div>
      {f && (
        <div style={{ ...S.socioCard, marginBottom: 12 }}>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>{f.tipo === 'PAGO' ? 'Pago a Alejandro' : f.tipo === 'COBRO' ? 'Cobro de Alejandro' : 'Ajuste'}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input type="date" style={S.input} value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} />
            <input type="number" inputMode="decimal" placeholder="Monto $" style={S.input} value={f.monto} onChange={e => setF({ ...f, monto: e.target.value })} />
            {f.tipo !== 'AJUSTE' && <select style={S.input} value={f.medio} onChange={e => setF({ ...f, medio: e.target.value })}><option>TRANSFERENCIA</option><option>EFECTIVO</option></select>}
            {f.tipo === 'AJUSTE' && <select style={S.input} value={f.signo} onChange={e => setF({ ...f, signo: e.target.value })}><option value="+">Suma (le debemos más)</option><option value="-">Resta (le debemos menos)</option></select>}
            <input placeholder="Detalle (opcional)" style={{ ...S.input, flex: '1 1 200px' }} value={f.obs} onChange={e => setF({ ...f, obs: e.target.value })} />
          </div>
          <div style={{ marginTop: 8 }}><button style={{ ...S.btnSm, background: '#171D80', color: '#fff' }} onClick={guardar}>Guardar</button> <button style={S.btnSm} onClick={() => setF(null)}>Cancelar</button></div>
        </div>
      )}
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{['FECHA', 'DETALLE', 'SUMA (le debemos)', 'RESTA', 'SALDO', ''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
          <tbody>
            {!m.length && <tr><td colSpan={6} style={S.empty}>Sin movimientos desde el 01/01/27.</td></tr>}
            {m.map((x, i) => (
              <tr key={x.k} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={S.td}>{fmtF(x.fecha)}</td><td style={S.td}>{x.txt}</td>
                <td style={S.td}>{x.mas ? fmt(x.mas) : ''}</td><td style={S.td}>{x.menos ? fmt(x.menos) : ''}</td>
                <td style={{ ...S.td, fontWeight: 600 }}>{fmt(x.saldo)}</td>
                <td style={S.td}>{x.id && <button style={S.btnSm} onClick={() => borrar(x.id)}>✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {verHist && hist && (
        <div style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
            <div style={{ fontWeight: 600 }}>Historial 2021–2026 (del Excel) · {hist.length} movimientos · cierra en {fmt(hist[hist.length - 1].saldo)}</div>
            <button style={S.btnSm} onClick={compartirHist}>📄 PDF del historial</button>
          </div>
          <div style={{ ...S.tableWrap, maxHeight: 480, overflowY: 'auto' }}>
            <table style={S.table}>
              <thead><tr>{['FECHA', 'DETALLE', 'DEUDA', 'PAGO', 'SALDO'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
              <tbody>
                {[...hist].reverse().map((x, i) => (
                  <tr key={x.k} style={i % 2 ? { background: '#fafafa' } : {}}>
                    <td style={S.td}>{fmtF(x.fecha)}</td><td style={S.td}>{x.txt}</td>
                    <td style={S.td}>{x.mas ? fmt(x.mas) : ''}</td><td style={S.td}>{x.menos ? fmt(x.menos) : ''}</td>
                    <td style={{ ...S.td, fontWeight: 600 }}>{fmt(x.saldo)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div style={{ fontSize: 11, color: '#888', marginTop: 8 }}>Las placas que le vendemos (fac SB-ALEJANDR) y su mano de obra en obras (modalidad Alejandro) entran solas desde Ventas. Fletes a cargo nuestro.</div>
    </div>
  )
}

function TabObras(props) {
  const [vista, setVista] = useState('obras')
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {[['obras', 'Obras'], ['ale', 'Cuenta Alejandro']].map(([k, t]) => <button key={k} onClick={() => setVista(k)} style={{ ...S.btnSm, padding: '6px 14px', ...(vista === k ? { background: '#171D80', color: '#fff' } : {}) }}>{t}</button>)}
      </div>
      {vista === 'obras' ? <TabObrasLista {...props} /> : <CuentaAlejandro ventas={props.ventas} />}
    </div>
  )
}

function TabObrasLista({ ventas, cobros, onUpdate }) {
  const [filtro, setFiltro] = useState('accion')
  const [abierta, setAbierta] = useState(null)
  const obras = ventas.filter(v => String(v.modal || '').startsWith('OBRA'))
  const mapa = {}
  obras.forEach(v => { const k = v.obraId ? 'o' + v.obraId : v.id; (mapa[k] = mapa[k] || []).push(v) })
  const grupos = Object.values(mapa).map(vs => {
    vs.sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
    const cab = vs.find(v => v.presupuestoTotal > 0) || vs[0]
    const pt = cab.presupuestoTotal || 0
    const s = vs.reduce((a, v) => a + sivaDe(v), 0), c = vs.reduce((a, v) => a + civaDe(v), 0)
    const k = c > 0 ? s / c : 1 / 1.21
    // una factura marcada COBRADA se toma como cobrada completa aunque falte cargar el detalle del pago
    const cobDe = v => String(v.estado || '').startsWith('COBRADO') ? Math.max(civaDe(v), cobPara(v.fac, cobros)) : cobPara(v.fac, cobros)
    const cobFac = vs.reduce((a, v) => a + cobDe(v), 0)
    const acu = cab.obraId ? cobros.filter(x => x.fac === 'PPTO-' + cab.obraId).reduce((a, x) => a + (parseFloat(x.monto) || 0), 0) : 0
    const por = pt > 0 ? Math.max(pt - s, 0) : 0
    // el efectivo a cuenta cubre primero lo que todavia no se facturo; el excedente baja el saldo facturado
    const cubre = Math.min(acu, por), por2 = por - cubre
    const saldo = c - cobFac - (acu - cubre)
    const facturas = vs.map(v => { const t = civaDe(v), cb = cobDe(v); return { v, t, cb, sd: t - cb } })
    const sinRetirar = vs.filter(v => !salio(v)).reduce((a, v) => a + (v.lineas || []).reduce((x, l) => x + (parseFloat(l.cant) || 0), 0), 0)
    const cobradoNet = cobFac * k + acu, saldoNet = Math.max(saldo * k, 0)
    return { vs, cab, pt, s, c, k, facturas, cobFac, acu, por: por2, saldo, saldoNet, cobradoNet, sinRetirar }
  })
  const estado = g => {
    const faltaFact = g.pt > 0 && g.por > 1000, faltaCobrar = g.saldoNet > 1000
    return { faltaFact, faltaCobrar, cerrada: g.pt > 0 && !faltaFact && !faltaCobrar, sinPpto: g.pt <= 0 }
  }
  const conPpto = grupos.filter(g => g.pt > 0)
  const act = conPpto.filter(g => { const e = estado(g); return e.faltaFact || e.faltaCobrar })
  const sum = (l, f) => l.reduce((a, g) => a + f(g), 0)
  const filtros = [
    ['accion', 'Qué hacer', act.length],
    ['facturar', 'Falta facturar', conPpto.filter(g => estado(g).faltaFact).length],
    ['cobrar', 'Falta cobrar', conPpto.filter(g => estado(g).faltaCobrar).length],
    ['cerradas', 'Cerradas', conPpto.filter(g => estado(g).cerrada).length],
    ['sinppto', 'Sin presupuesto', grupos.filter(g => g.pt <= 0).length],
  ]
  let lista = filtro === 'accion' ? act : filtro === 'facturar' ? conPpto.filter(g => estado(g).faltaFact) : filtro === 'cobrar' ? conPpto.filter(g => estado(g).faltaCobrar) : filtro === 'cerradas' ? conPpto.filter(g => estado(g).cerrada) : grupos.filter(g => g.pt <= 0)
  lista = [...lista].sort((a, b) => filtro === 'cerradas' || filtro === 'sinppto' ? (b.cab.fecha || '').localeCompare(a.cab.fecha || '') : (b.saldoNet + b.por) - (a.saldoNet + a.por))
  const m = (l, v, sub, c) => <div key={l} style={{ ...S.metric, flex: '1 1 150px' }}><div style={S.metricLabel}>{l}</div><div style={{ ...S.metricVal, ...(c ? { color: c } : {}) }}>{v}</div><div style={{ fontSize: 11, color: '#888', marginTop: 2 }}>{sub}</div></div>
  const chip = (txt, bg, col) => <span style={{ display: 'inline-block', padding: '4px 10px', borderRadius: 14, fontSize: 12, fontWeight: 600, background: bg, color: col, marginRight: 6, marginBottom: 4 }}>{txt}</span>
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
        {m('Presupuestos (obras activas)', fmt(sum(act, g => g.pt)), '+ IVA · ' + act.length + ' obras')}
        {m('Falta facturar', fmt(sum(conPpto, g => estado(g).faltaFact ? g.por : 0)), '+ IVA', '#854F0B')}
        {m('Facturado sin cobrar', fmt(sum(conPpto, g => g.saldoNet)), '+ IVA', '#A32D2D')}
        {m('Cobrado (todas)', fmt(sum(conPpto, g => g.cobradoNet)), '+ IVA')}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingBottom: 12 }}>
        {filtros.map(([k, t, n]) => <button key={k} onClick={() => setFiltro(k)} style={{ ...S.btnSm, ...(filtro === k ? { background: '#171D80', color: '#fff' } : {}) }}>{t} ({n})</button>)}
      </div>
      {!lista.length && <div style={S.empty}>No hay obras en esta vista.</div>}
      {lista.map(g => {
        const e = estado(g), base = Math.max(g.pt, g.s, 1)
        const pF = Math.min(100, g.s / base * 100), pC = Math.min(pF, g.cobradoNet / base * 100)
        const open = abierta === g.cab.id
        return (
          <div key={g.cab.id} style={{ background: '#fff', border: '1px solid #e5e5ea', borderLeft: '5px solid ' + (e.cerrada ? '#3B6D11' : e.faltaCobrar ? '#A32D2D' : e.faltaFact ? '#E0A100' : '#bbb'), borderRadius: 10, padding: 14, marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 15 }}>{g.cab.cliente}</div>
                <div style={{ fontSize: 12, color: '#888', marginTop: 2 }}>{g.cab.obraId ? 'Ppto ' + g.cab.obraId + ' · ' : ''}Fac. {g.vs.map(v => v.fac).join(' · ')}</div>
              </div>
              <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                {g.pt > 0 && <><div style={{ fontWeight: 700, fontSize: 15 }}>{fmt(g.pt)}</div><div style={{ fontSize: 11, color: '#888' }}>+ IVA presup.</div></>}
              </div>
            </div>
            {g.pt > 0 && <div style={{ marginTop: 10 }}>
              <div style={{ height: 10, background: '#eee', borderRadius: 6, position: 'relative', overflow: 'hidden' }}>
                <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pF + '%', background: '#E8B84A' }} />
                <div style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: pC + '%', background: '#3B6D11' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#666', marginTop: 4 }}>
                <span>Facturado {Math.round(g.s / base * 100)}%</span><span>Cobrado {Math.round(g.cobradoNet / base * 100)}%</span>
              </div>
            </div>}
            <div style={{ marginTop: 10 }}>
              {e.cerrada && chip('✓ Cerrada: facturada y cobrada', '#EAF3DE', '#27500A')}
              {e.faltaFact && chip('Facturar ' + fmt(g.por) + ' + IVA (' + Math.round(g.por / g.pt * 100) + '% del ppto)', '#FFF3D6', '#854F0B')}
              {e.faltaCobrar && chip('Cobrar ' + fmt(g.saldoNet) + ' + IVA', '#FCEBEB', '#791F1F')}
              {g.sinRetirar > 0 && chip(g.sinRetirar + ' placas sin retirar', '#E6F0FB', '#0C447C')}
              {e.sinPpto && chip('Cargá el presupuesto total para ver el avance', '#eee', '#555')}
            </div>
            {g.cab.obs && <div style={{ fontSize: 12, color: '#777', marginTop: 4, ...(open ? {} : { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }) }}>{g.cab.obs}</div>}
            <button onClick={() => setAbierta(open ? null : g.cab.id)} style={{ ...S.btnSm, marginTop: 8 }}>{open ? 'Ocultar detalle ▲' : 'Ver detalle ▼'}</button>
            {open && <div style={{ marginTop: 10, borderTop: '1px solid #eee', paddingTop: 10 }}>
              <div style={{ fontSize: 12, color: '#888', marginBottom: 6 }}>Facturas (importes + IVA = total factura)</div>
              {g.facturas.map(f => (
                <div key={f.v.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, padding: '4px 0', borderBottom: '1px dashed #eee', gap: 8 }}>
                  <span><strong>{f.v.fac}</strong> · {fmtF(f.v.fecha)}</span>
                  <span>{fmt(sivaDe(f.v))} + IVA · <span style={{ color: f.sd > 1 ? '#A32D2D' : '#3B6D11', fontWeight: 600 }}>{f.sd > 1 ? 'debe ' + fmt(f.sd / 1.21 * (sinIva(f.v) ? 1.21 : 1)) + ' + IVA' : 'cobrada'}</span></span>
                </div>
              ))}
              {g.acu > 0 && <div style={{ fontSize: 13, padding: '4px 0' }}>Efectivo a cuenta (sin factura): <strong>{fmt(g.acu)}</strong></div>}
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 10, alignItems: 'center' }}>
                <label style={{ fontSize: 12, color: '#888' }}>Presupuesto total + IVA<br /><input type="number" style={{ ...S.input, width: 140, padding: '4px 6px', fontSize: 13, textAlign: 'right' }} defaultValue={g.pt || ''} placeholder="total ppto" onBlur={ev => { const n = parseFloat(ev.target.value) || 0; if (n !== g.pt) onUpdate(g.cab.id, { presupuestoTotal: n }) }} /></label>
                <label style={{ fontSize: 12, color: '#888' }}>Responsable<br /><select style={{ ...S.input, padding: '4px 6px', fontSize: 13 }} value={g.cab.modal} onChange={ev => g.vs.forEach(v => onUpdate(v.id, { modal: ev.target.value }))}><option value="OBRA ALEJANDRO">Alejandro</option><option value="OBRA AGUSTIN">Agustín</option></select></label>
              </div>
            </div>}
          </div>
        )
      })}
    </div>
  )
}

function TabClientes({ ventas, cobros }) {
  const mapa = {}
  ventas.forEach(v => { if (!mapa[v.cliente]) mapa[v.cliente] = { civa: 0, siva: 0, cob: 0 }; mapa[v.cliente].civa += civaDe(v); mapa[v.cliente].siva += sivaDe(v) })
  cobros.forEach(c => { if (c.cliente && mapa[c.cliente]) mapa[c.cliente].cob += parseFloat(c.monto) || 0 })
  return (
    <div style={S.tableWrap}>
      <table style={S.table}>
        <thead><tr>{['CLIENTE','S/IVA','C/IVA','COBRADO','SALDO','ESTADO'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
        <tbody>
          {!Object.keys(mapa).length && <tr><td colSpan={6} style={S.empty}>Sin clientes.</td></tr>}
          {Object.entries(mapa).map(([n, d], i) => {
            const saldo = d.civa - d.cob, ok = Math.abs(saldo) < 1
            return (
              <tr key={n} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={{ ...S.td, fontWeight: 600 }}>{n}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(d.siva)}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(d.civa)}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(d.cob)}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600, color: ok ? '#3B6D11' : saldo > 0 ? '#A32D2D' : '#854F0B' }}>{fmt(saldo)}</td>
                <td style={S.td}>{ok ? <span style={S.badgeOk}>Al día</span> : saldo > 0 ? <span style={S.badgeDanger}>Debe {fmt(saldo)}</span> : <span style={S.badgeWarn}>A favor</span>}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

function TabSocios({ ventas, onUpdate }) {
  const grupos = [
    { modal: 'OBRA ALEJANDRO', titulo: 'Alejandro', color: '#3C3489', gan: v => v.placas - v.costo - v.moAlej },
    { modal: 'OBRA AGUSTIN', titulo: 'Agustín', color: '#3C3489', gan: v => (v.placas - v.costo) * 0.5 },
    { modal: 'PLACAS + MECANIZADO', titulo: 'Alfredo (mecanizado)', color: '#27500A', gan: v => v.meca - v.alfredo },
  ]
  const ciclo = ['PENDIENTE', 'PARCIAL', 'PAGADO']
  return (
    <div>
      {grupos.map(g => {
        const lista = ventas.filter(v => v.modal === g.modal)
        const pend = lista.filter(v => v.pagadoSocio !== 'PAGADO').reduce((s, v) => s + g.gan(v), 0)
        const pag = lista.filter(v => v.pagadoSocio === 'PAGADO').reduce((s, v) => s + g.gan(v), 0)
        return (
          <div key={g.modal} style={S.socioCard}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 15, color: g.color }}>{g.titulo}</div>
              <div style={{ display: 'flex', gap: 20, fontSize: 12 }}>
                <span style={{ color: '#888' }}>Pendiente: <strong style={{ color: '#A32D2D' }}>{fmt(pend)}</strong></span>
                <span style={{ color: '#888' }}>Pagado: <strong style={{ color: '#3B6D11' }}>{fmt(pag)}</strong></span>
              </div>
            </div>
            <div style={S.tableWrap}>
              <table style={S.table}>
                <thead><tr>{['N° FAC','FECHA','CLIENTE','LES CORRESPONDE','ESTADO PAGO',''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
                <tbody>
                  {!lista.length && <tr><td colSpan={6} style={S.empty}>Sin trabajos.</td></tr>}
                  {lista.map((v, i) => {
                    const est = v.pagadoSocio || 'PENDIENTE'
                    const badge = est === 'PAGADO' ? S.badgeOk : est === 'PARCIAL' ? S.badgeWarn : S.badgeDanger
                    return (
                      <tr key={v.id} style={i % 2 ? { background: '#fafafa' } : {}}>
                        <td style={{ ...S.td, fontWeight: 600 }}>{v.fac}</td>
                        <td style={S.td}>{fmtF(v.fecha)}</td>
                        <td style={S.td}>{v.cliente}</td>
                        <td style={{ ...S.td, fontWeight: 600, color: g.color }}>{fmt(g.gan(v))}</td>
                        <td style={S.td}><span style={badge}>{est}</span></td>
                        <td style={S.td}><button style={S.btnSm} onClick={() => onUpdate(v.id, { pagadoSocio: ciclo[(ciclo.indexOf(est) + 1) % 3] })}>↻ Cambiar</button></td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {/* Botón taller solo para Alfredo */}
            {g.modal === 'PLACAS + MECANIZADO' && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <a href="/taller-alfredo" style={{ padding: '7px 16px', background: '#171D80', color: '#fff', borderRadius: 8, fontSize: 13, fontWeight: 500, textDecoration: 'none' }}>
                  Ver stock en taller →
                </a>
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function EstadisticasLink() {
  return (
    <div style={{ padding: 32, textAlign: 'center' }}>
      <div style={{ fontSize: 14, color: '#888', marginBottom: 16 }}>Las estadísticas se abren en pantalla completa.</div>
      <a href="/estadisticas" style={{ display: 'inline-block', padding: '10px 24px', background: '#171D80', color: '#fff', borderRadius: 8, fontSize: 14, fontWeight: 500, textDecoration: 'none' }}>
        Ver estadísticas →
      </a>
    </div>
  )
}

function FG({ l, children }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><label style={{ fontSize: 12, color: '#888' }}>{l}</label>{children}</div>
}
function MBadge({ m }) {
  const map = { 'PLACAS': ['#E6F1FB','#0C447C','Placas'], 'PLACAS + MECANIZADO': ['#EAF3DE','#27500A','Placa+Meca'], 'OBRA ALEJANDRO': ['#EEEDFE','#3C3489','Alejandro'], 'OBRA AGUSTIN': ['#FAECE7','#712B13','Agustín'] }
  const [bg, color, label] = map[m] || ['#eee','#333',m]
  return <span style={{ background: bg, color, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 }}>{label}</span>
}
// Si el cobro de la venta esta en CAJA DEPOSITO (efectivo todavia en el deposito), el estado muestra eso en vez de COBRADO
const estadoVisible = (v, cobros) => {
  const e = v.estado || ''
  if (!e.startsWith('COBRADO') || !cobros) return e
  const caja = cobros.some(c => String(c.fac) === String(v.fac) && c.medio === 'CAJA DEPOSITO')
  return caja ? e.replace('COBRADO', 'C DEPOSITO') : e
}
function EBadge({ e }) {
  // Semaforo: rojo = pendiente, amarillo = solo cobrado o solo entregado (o entrega parcial), verde = cobrado y entregado
  const ROJO = ['#FADBD8','#A32D2D'], AMARILLO = ['#FFF1B8','#7A5B00'], VERDE = ['#D5F0D0','#1E6B1E']
  const NARANJA = ['#FFDDB3','#8A4B00']
  const map = { 'C DEPOSITO': NARANJA, 'C DEPOSITO+ENTREGADO': NARANJA, 'C DEPOSITO+PRE ENTREGA': NARANJA, 'PENDIENTE': ROJO, 'COBRADO': AMARILLO, 'ENTREGADO': AMARILLO, 'PRE ENTREGA': AMARILLO, 'COBRADO+PRE ENTREGA': AMARILLO, 'COBRADO+ENTREGADO': VERDE }
  const [bg, color] = map[e] || ['#eee','#333']
  return <span style={{ background: bg, color, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 }}>{e}</span>
}

const S = {
  app: { fontFamily: 'system-ui,-apple-system,sans-serif', maxWidth: 1100, margin: '0 auto', paddingBottom: 40, minHeight: '100vh', background: '#f9fafb' },
  header: { background: '#171D80', color: '#fff', padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', position: 'sticky', top: 0, zIndex: 100 },
  headerTitle: { fontWeight: 700, fontSize: 16, letterSpacing: 1 },
  tabs: { display: 'flex', borderBottom: '1px solid #e5e7eb', overflowX: 'auto', background: '#fff', position: 'sticky', top: 48, zIndex: 99 },
  tab: { padding: '10px 14px', border: 'none', background: 'none', cursor: 'pointer', fontSize: 13, color: '#666', borderBottom: '2px solid transparent', whiteSpace: 'nowrap', flexShrink: 0 },
  tabActive: { color: '#171D80', borderBottom: '2px solid #171D80', fontWeight: 600 },
  content: { padding: 16 },
  card: { background: '#fff', border: '0.5px solid #e5e7eb', borderRadius: 12, padding: '14px 16px', marginBottom: 12 },
  cardTitle: { fontSize: 13, fontWeight: 600, marginBottom: 12 },
  metrics: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(120px,1fr))', gap: 10, marginBottom: 16 },
  metric: { background: '#f5f5f5', borderRadius: 8, padding: 12, textAlign: 'center' },
  metricLabel: { fontSize: 11, color: '#888', marginBottom: 4 },
  metricVal: { fontSize: 18, fontWeight: 600 },
  tableWrap: { overflowX: 'auto', border: '0.5px solid #e5e7eb', borderRadius: 8 },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
  th: { background: '#f5f5f5', padding: '7px 8px', textAlign: 'left', fontWeight: 500, fontSize: 11, color: '#666', borderBottom: '1px solid #e5e7eb', whiteSpace: 'nowrap' },
  td: { padding: '7px 8px', borderBottom: '0.5px solid #f0f0f0', verticalAlign: 'middle' },
  empty: { textAlign: 'center', color: '#888', padding: 24 },
  formRow: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(140px,1fr))', gap: 10, marginBottom: 12 },
  input: { border: '1px solid #d1d5db', borderRadius: 8, padding: '7px 10px', fontSize: 13, width: '100%', background: '#fff', color: '#111' },
  sep: { height: 1, background: '#e5e7eb', margin: '14px 0' },
  btn: { padding: '7px 14px', border: '1px solid #d1d5db', borderRadius: 8, background: '#fff', cursor: 'pointer', fontSize: 13 },
  btnPrimary: { padding: '7px 14px', border: 'none', borderRadius: 8, background: '#171D80', color: '#fff', cursor: 'pointer', fontSize: 13, fontWeight: 500 },
  btnSm: { padding: '4px 10px', border: '1px solid #d1d5db', borderRadius: 6, background: '#fff', cursor: 'pointer', fontSize: 12 },
  btnDanger: { padding: '4px 10px', border: '1px solid #E24B4A', borderRadius: 6, background: '#fff', color: '#E24B4A', cursor: 'pointer', fontSize: 12 },
  badgeOk: { background: '#EAF3DE', color: '#27500A', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 },
  badgeDanger: { background: '#FCEBEB', color: '#791F1F', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 },
  badgeWarn: { background: '#FAEEDA', color: '#633806', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 },
  socioCard: { border: '0.5px solid #e5e7eb', borderRadius: 12, padding: '14px 16px', marginBottom: 12 },
}
