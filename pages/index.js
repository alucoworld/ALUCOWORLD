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
// Contenedores pedidos y en camino (proforma del proveedor). Al llegar, pasar sus lineas a INGRESOS.
const PEDIDOS = [
  { cont: 'T32', eta: '2027-02-15', etaTxt: 'febrero 2027', fob: 13.3, total: 58422.5, proforma: '6/11/2026', lineas: [['1008002-1006001', 200], ['1006015-1008009', 120], ['1008002-1008014', 90], ['1008014-1008007', 90], ['1006015-1006017', 90]], nota: 'Proforma AL2026110603: 4.425 m² a USD 13,30 + certificación USD 570 − descuento USD 1.000 = USD 58.422,50.' },
  { cont: 'T33', eta: '2027-03-15', etaTxt: 'marzo 2027', fob: 13, fobMadera: 16, total: 60195, proforma: '29/12/2026', lineas: [['1008002-1006001', 125], ['1006015-1008008', 90], ['1008002-1008014', 125], ['1008014-1008007', 90], ['1006015-201235', 160]], pago: '30% antes de producir, 50% antes del embarque, 20% contra copia del BL' },
]
const ingDe = cod => INGRESOS.filter(i => i.combo === cod).reduce((a, i) => a + i.cant, 0)
const ingDespues = (cod, fecha) => INGRESOS.filter(i => i.combo === cod && i.fecha > fecha).reduce((a, i) => a + i.cant, 0)
const COMBOS = COMBOS_BASE.map(c => [c[0], c[1], c[2] + ingDe(c[0])])
const COLORES = ["Blanco","Naranja","Madera Clara","Azul","Verde","Amarillo","Oak","Bronze","Silver","Grafito","Negro","Brush","Silver Mate","Oro","Rojo","Mirror"]
const TABS = ["Ventas","+ Nueva","Cobros","Stock","Despacho","Clientes","Socios","Estadísticas","Importar","Dashboard","Obras","Presupuestos","Rentabilidad"]
const ORDEN_TABS = [9,0,1,11,12,10,2,3,4,5,6,7,8]
const GRUPOS = [['🏠 Inicio', [9]], ['Ventas', [0,1,11,5]], ['Cobros', [2]], ['Stock', [3,4]], ['Obras', [10,6]], ['Análisis', [12,7]], ['Importar', [8]]]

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
      {(() => {
        const ok = i => !(soloLectura && (i === 1 || i === 8))
        const grupos = GRUPOS.map(([n, ids]) => [n, ids.filter(ok)]).filter(([, ids]) => ids.length)
        const g = grupos.find(([, ids]) => ids.includes(tab)) || grupos[0]
        return (
          <div style={{ position: 'sticky', top: 48, zIndex: 99, background: '#fff' }}>
            <div style={{ ...S.tabs, position: 'static' }}>
              {grupos.map(([n, ids]) => (
                <button key={n} onClick={() => setTab(g[0] === n ? tab : ids[0])} style={{ ...S.tab, fontWeight: 600, ...(g[0] === n ? S.tabActive : {}) }}>{n}</button>
              ))}
            </div>
            {g[1].length > 1 && (
              <div style={{ display: 'flex', gap: 6, padding: '8px 10px', overflowX: 'auto', background: '#f4f5fb', borderBottom: '1px solid #e5e7eb' }}>
                {g[1].map(i => (
                  <button key={i} onClick={() => setTab(i)} style={{ padding: '6px 12px', borderRadius: 16, border: '1px solid ' + (tab === i ? '#171D80' : '#d6d8e6'), background: tab === i ? '#171D80' : '#fff', color: tab === i ? '#fff' : '#444', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0 }}>{TABS[i]}</button>
                ))}
              </div>
            )}
          </div>
        )
      })()}
      <div style={S.content}>
        {tab === 11 && <TabPresupuestos />}
        {tab === 12 && <TabRentabilidad ventas={ventas} onUpdate={updateVenta} />}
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
const gananciaDe = v => v.sinGanancia ? 0 : v.modal === 'OBRA AGUSTIN' ? ((v.placas || 0) - (v.costo || 0) - (v.moAlej || 0)) * 0.5 : (v.placas || 0) + (v.meca || 0) - (v.costo || 0) - (v.alfredo || 0) - (v.moAlej || 0)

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
  const [rem, setRem] = useState(null)
  const sel = mes && (mes === 'todos' || meses.includes(mes)) ? mes : (meses[0] || 'todos')
  const [fp, setFp] = useState('')   // '' | SALDO | RETIRO
  const saldoV = v => civaDe(v) - cobPara(v.fac, todosCobros)
  const porCobrar = v => !v.sinGanancia && !/COBRADO/.test(estadoVisible(v, todosCobros) || '') && saldoV(v) > 1
  const porRetirar = v => !v.entrega && (v.lineas || []).length > 0 && (v.fecha || '') >= STOCK_FECHA && !/OBRA/.test(v.modal || '')
  const nSaldo = todas.filter(porCobrar).length, nRet = todas.filter(porRetirar).length
  const ventas = (fp === 'SALDO' ? todas.filter(porCobrar) : fp === 'RETIRO' ? todas.filter(porRetirar) : sel === 'todos' ? todas : todas.filter(v => (v.fecha || '').startsWith(sel))).slice().sort(porFechaFac)
  const recordar = v => {
    const nom = String(v.cliente || '').split(' ')[0]
    const txt = fp === 'RETIRO'
      ? `Hola ${nom}! ¿Cómo andás? Te escribo por tu pedido de la factura ${v.fac}: ya lo tenemos listo para retirar. ¿Qué día te queda bien para coordinar el retiro? Gracias 🙌\nMarcos, Alucoworld`
      : `Hola ${nom}! ¿Cómo andás? Te escribo por la factura ${v.fac} del ${fmtF(v.fecha)}: queda un saldo de ${fmt(saldoV(v))}. ¿Me confirmás cuándo lo podés abonar? Cualquier cosa lo vemos. Gracias 🙌\nMarcos, Alucoworld`
    window.open('https://wa.me/?text=' + encodeURIComponent(txt), '_blank')
  }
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
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
        {[['', 'Por mes'], ['SALDO', '💰 Me deben · ' + nSaldo], ['RETIRO', '📦 Por retirar · ' + nRet]].map(([k, t]) => <button key={k} style={{ ...S.btnSm, ...(fp === k ? { background: '#171D80', color: '#fff', borderColor: '#171D80' } : {}) }} onClick={() => setFp(k)}>{t}</button>)}
      </div>
      <div style={S.metrics}>
        {[['Placas vendidas', tPl.toLocaleString('es-AR')], ['Total s/IVA', fmt(tS)], ['Total c/IVA', fmt(tC)], ['Cobrado', fmt(tCob)],
          ['Saldo pendiente', fmt(tSaldo), tSaldo > 0 ? '#A32D2D' : '#3B6D11']
        ].map(([l, v, c]) => (
          <div key={l} style={S.metric}><div style={S.metricLabel}>{l}</div><div style={{ ...S.metricVal, ...(c ? { color: c } : {}) }}>{v}</div></div>
        ))}
      </div>
      <SubirFacturas ventas={todas} />
      {rem && <RemitoModal v={rem} ventas={todas} onClose={() => setRem(null)} onSave={(vv, r) => onUpdate(vv.id, { remito: r })} />}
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
                  <td style={{ ...S.td, whiteSpace: 'nowrap' }}>{fp && !SOLO_LECTURA && <button style={{ ...S.btnSm, marginRight: 4 }} onClick={() => recordar(v)}>💬 Recordar</button>}<span style={{ marginRight: 4 }}><FacturaPdfBtn fac={v.fac} /></span>{(v.lineas || []).length > 0 && <button style={{ ...S.btnSm, marginRight: 4 }} title="Remito para el depósito" onClick={() => { setRem(v); window.scrollTo(0, 0) }}>📄 Remito</button>}<button style={S.btnDanger} onClick={() => onDelete(v.id)}>×</button></td>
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

const ING_NOM = { '1008002': 'Bright Silver', '1006001': 'Metallic Grey', '1008014': 'Black', '1006015': 'Milk White', '1008009': 'Dark Blue', '1008008': 'Green', '1008007': 'Red', '1006017': 'Bronze', '1008030': 'Silver Brushed', '1008011': 'Yellow', '1008033': 'Mirror', '201235': 'DJZ-201235 Wood Anti-Scratch', '1006042': 'Oak', '1008024': 'Orange', '1008001': 'Silver' }
const nomIng = cod => cod.split(/[-+]/).map(c => (ING_NOM[c] ? c + ' ' + ING_NOM[c] : c)).join(' + ')
function PedidoBorrador({ nombre }) {
  const [p, setP] = useState(null)
  const [msg, setMsg] = useState('')
  useEffect(() => { fetch('/api/pedido-borrador', { cache: 'no-store' }).then(r => r.json()).then(d => setP(d || { cont: nombre, lineas: [['1008002-1006001', 290], ['1008002-1008014', 90]] })).catch(() => {}) }, [nombre])
  if (!p) return null
  const tot = p.lineas.reduce((a, l) => a + (parseFloat(l[1]) || 0), 0)
  const set = (i, k, v) => setP({ ...p, lineas: p.lineas.map((l, j) => j === i ? (k === 0 ? [v, l[1]] : [l[0], v]) : l) })
  const guardar = async () => { await fetch('/api/pedido-borrador', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(p) }); setMsg('Guardado ✓') }
  const texto = () => 'Hi Shane, order ' + p.cont + ' (1 x 40HC, 590 sheets, 1.5 x 5.0 m, 4 mm / 0.40 / 0.40):\n' + p.lineas.filter(l => l[0] && parseFloat(l[1]) > 0).map(l => '- ' + nomIng(l[0]) + ': ' + l[1] + ' sheets').join('\n') + '\nTotal: ' + tot + ' sheets.\nPlease send the proforma invoice. Thanks!'
  const copiar = async () => { try { await navigator.clipboard.writeText(texto()); setMsg('Mensaje copiado ✓ (en inglés, para pegar en el grupo de WhatsApp)') } catch { setMsg(texto()) } }
  const opciones = COMBOS.map(c => [c[0], c[1].replace('ACM ', '')])
  return (
    <div style={{ ...S.card, border: '1px solid #171D80', marginBottom: 12 }}>
      <div style={S.cardTitle}>{p.cont} · borrador del próximo pedido</div>
      {p.lineas.map((l, i) => (
        <div key={i} style={{ display: 'flex', gap: 6, marginBottom: 6, alignItems: 'center' }}>
          <select style={{ ...S.input, flex: 1 }} value={l[0]} onChange={e => set(i, 0, e.target.value)}>
            <option value="">Elegir combinación…</option>
            {opciones.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
          </select>
          <input style={{ ...S.input, width: 80 }} type="number" value={l[1]} onChange={e => set(i, 1, e.target.value)} />
          <button style={S.btnDanger} onClick={() => setP({ ...p, lineas: p.lineas.filter((_, j) => j !== i) })}>×</button>
        </div>
      ))}
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, margin: '8px 0' }}>
        <button style={S.btnSm} onClick={() => setP({ ...p, lineas: [...p.lineas, ['', 90]] })}>+ Agregar combinación</button>
        <span style={{ fontWeight: 700, color: tot === 590 ? '#3B6D11' : tot > 590 ? '#A32D2D' : '#854F0B' }}>{tot} / 590 placas{tot < 590 ? ' · faltan ' + (590 - tot) : tot > 590 ? ' · sobran ' + (tot - 590) : ' ✓'}</span>
      </div>
      {p.lineas.some(l => l[0] && parseFloat(l[1]) > 0 && parseFloat(l[1]) < 90) && <div style={{ fontSize: 12, color: '#854F0B' }}>⚠️ Mínimo 90 placas por combinación (excepto las que ya acordaste en 70).</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
        <button style={S.btnPrimary} onClick={guardar}>Guardar borrador</button>
        <button style={S.btn} onClick={copiar}>📋 Copiar mensaje para Shane</button>
      </div>
      {msg && <div style={{ fontSize: 12, marginTop: 6, whiteSpace: 'pre-wrap', color: '#444' }}>{msg}</div>}
    </div>
  )
}

function Reposicion({ ventas }) {
  const [meses, setMeses] = useState(4)
  const [ritmo, setRitmo] = useState('')
  const nom = c => (COMBOS.find(x => x[0] === c) || [c, c])[1].replace('ACM ', '')
  const eg = {}, pend = {}, dem = {}
  COMBOS.forEach(c => { eg[c[0]] = 0 })
  sumLineas(ventas.filter(cuentaStock), eg)
  sumLineas(ventas.filter(v => !salio(v)), pend)
  ventas.filter(v => (v.fecha || '') >= STOCK_FECHA).forEach(v => (v.lineas || []).forEach(l => { if (l.combo) dem[l.combo] = (dem[l.combo] || 0) + (parseFloat(l.cant) || 0) }))
  const dias = Math.max(15, (Date.now() - new Date(STOCK_FECHA).getTime()) / 864e5)
  const obsTot = Object.values(dem).reduce((a, b) => a + b, 0) / dias * 30
  const totMes = parseFloat(ritmo) || 300   // promedio de la empresa; lo observado (1 mes) es poco confiable
  const k = obsTot ? totMes / obsTot : 1
  const lleg = (cont, c) => (PEDIDOS.find(p => p.cont === cont)?.lineas || []).filter(l => l[0] === c).reduce((a, l) => a + l[1], 0)
  const codes = [...new Set([...COMBOS.map(c => c[0]), ...PEDIDOS.flatMap(p => p.lineas.map(l => l[0])), ...Object.keys(dem)])]
  const filas = codes.map(c => {
    const disp = (COMBOS.find(x => x[0] === c)?.[2] || 0) - (eg[c] || 0) - (pend[c] || 0)
    const mes = (dem[c] || 0) / dias * 30 * k
    const t32 = lleg('T32', c), t33 = lleg('T33', c)
    const finFeb = disp - mes * 1.5 + t32     // T32 llega a mitad de febrero (aprox.)
    const finMar = disp - mes * 2.5 + t32 + t33
    const necesidad = Math.max(0, mes * meses - finMar)
    const sug = necesidad < 30 ? 0 : Math.max(90, Math.ceil(necesidad / 10) * 10)
    return { c, n: nom(c), disp, mes, t32, t33, finFeb, finMar, sug, cob: mes > 0 ? disp / mes : null }
  }).filter(r => r.disp || r.mes || r.t32 || r.t33).sort((a, b) => b.mes - a.mes)
  const sugTot = filas.reduce((a, r) => a + r.sug, 0)
  const cel = (v, c) => <td style={{ ...S.td, textAlign: 'right', ...(c ? { color: c } : {}) }}>{v}</td>
  return (
    <div>
      <PedidoBorrador nombre="T34" />
      {PEDIDOS.map(p => (
        <div key={p.cont} style={{ ...S.card, marginBottom: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between' }}><b>{p.cont} · llega en {p.etaTxt}</b><span style={{ fontSize: 13 }}>{p.lineas.reduce((a, l) => a + l[1], 0)} placas · USD {p.total.toLocaleString('es-AR')}</span></div>
          <div style={{ fontSize: 12, color: '#555', margin: '4px 0' }}>FOB USD {p.fob}/m²{p.fobMadera ? ' (madera USD ' + p.fobMadera + ')' : ''} · proforma {p.proforma}{p.pago ? ' · ' + p.pago : ''}</div>
          <div style={{ fontSize: 13 }}>{p.lineas.map(l => l[1] + ' ' + nom(l[0])).join(' · ')}</div>
          {p.nota && <div style={{ fontSize: 12, color: '#854F0B', marginTop: 4 }}>⚠️ {p.nota}</div>}
        </div>
      ))}
      <div style={{ fontSize: 12, color: '#854F0B', marginBottom: 8 }}>
        T33 sube a USD 13/m² (T32 era 8,20): +59% en el costo de origen. Conviene revisar el costo base de USD 20/m² que usa el sistema.
      </div>
      <div style={{ ...S.card, marginBottom: 10 }}>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
          <span>Usando <b>{Math.round(totMes)} placas/mes</b> (tu promedio). Lo observado desde el 2/12 fue {Math.round(obsTot)}, con poco historial.</span>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 8 }}>
          <div><div style={S.metricLabel}>Ritmo a usar (placas/mes)</div><input style={{ ...S.input, width: 120 }} type="number" placeholder="300" value={ritmo} onChange={e => setRitmo(e.target.value)} /></div>
          <div><div style={S.metricLabel}>Meses a cubrir con el próximo pedido</div><input style={{ ...S.input, width: 120 }} type="number" value={meses} onChange={e => setMeses(parseFloat(e.target.value) || 1)} /></div>
        </div>
        <div style={{ fontSize: 11, color: '#888', marginTop: 6 }}>El ritmo total se reparte entre combinaciones según lo vendido desde el 2/12. Disponible = en depósito menos lo vendido sin despachar.</div>
      </div>
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{['COMBINACIÓN', 'HOY', 'VENTA/MES', 'LLEGA', 'FIN MAR', 'PEDIR T34'].map(h => <th key={h} style={{ ...S.th, padding: '8px 6px', fontSize: 11 }}>{h}</th>)}</tr></thead>
          <tbody>
            {filas.map((r, i) => (
              <tr key={r.c} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={{ ...S.td, fontWeight: 600, padding: '8px 6px' }}>{r.n}</td>
                {cel(r.disp, r.disp < 30 ? '#A32D2D' : null)}
                {cel(Math.round(r.mes))}
                <td style={{ ...S.td, textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap' }}>{r.t32 || r.t33 ? (r.t32 ? r.t32 + ' feb' : '') + (r.t32 && r.t33 ? ' + ' : '') + (r.t33 ? r.t33 + ' mar' : '') : ''}</td>
                {cel(Math.round(r.finMar), r.finMar < 30 ? '#A32D2D' : null)}
                {cel(r.sug || '', '#171D80')}
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td style={{ ...S.td, fontWeight: 700 }}>Total a pedir</td><td colSpan={4} style={S.td} /><td style={{ ...S.td, textAlign: 'right', fontWeight: 700, color: sugTot > 590 ? '#A32D2D' : '#171D80' }}>{sugTot}</td></tr></tfoot>
        </table>
      </div>
      <div style={{ fontSize: 11, color: '#888', marginTop: 8 }}>Un contenedor trae 590 placas (mínimo 90 por combinación). Regla: pedir cuando una combinación queda en 30 o menos. "Fin mar" descuenta la venta al ritmo indicado desde hoy y suma lo que llega en T32 y T33.</div>
    </div>
  )
}

function TabStock({ ventas }) {
  const [vst, setVst] = useState('stock')
  const eg = {}
  COMBOS.forEach(c => eg[c[0]] = 0)
  sumLineas(ventas.filter(cuentaStock), eg)
  const pend = {}
  sumLineas(ventas.filter(v => !salio(v)), pend)
  const barras = COMBOS.map(c => ({ label: c[1].replace('ACM ', ''), valor: c[2] - (eg[c[0]] || 0), color: colorDe(c[1]) })).filter(r => r.valor > 0).sort((a, b) => b.valor - a.valor)
  const totalBarras = barras.reduce((a, r) => a + r.valor, 0)
  const tg = <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>{[['stock', 'Stock'], ['repo', 'Contenedores y reposición']].map(([k, t]) => <button key={k} onClick={() => setVst(k)} style={vst === k ? S.btnPrimary : S.btn}>{t}</button>)}</div>
  if (vst === 'repo') return <div>{tg}<Reposicion ventas={ventas} /></div>
  return (
    <div>
    {tg}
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
        {[['obras', 'Obras'], ['ppto', 'Utilidad por presupuesto'], ['ale', 'Cuenta Alejandro']].map(([k, t]) => <button key={k} onClick={() => setVista(k)} style={{ ...S.btnSm, padding: '6px 14px', ...(vista === k ? { background: '#171D80', color: '#fff' } : {}) }}>{t}</button>)}
      </div>
      {vista === 'obras' ? <TabObrasLista {...props} /> : vista === 'ppto' ? <ObrasPorPresupuesto {...props} /> : <CuentaAlejandro ventas={props.ventas} />}
    </div>
  )
}

function ObrasPorPresupuesto({ ventas, cobros, onUpdate }) {
  const [lista, setLista] = useState([])
  const [form, setForm] = useState(null)
  const [abierta, setAbierta] = useState(null)
  const [busy, setBusy] = useState(false)
  const cargar = useCallback(async () => { try { setLista(await fetch('/api/obras-ppto', { cache: 'no-store' }).then(r => r.json())) } catch {} }, [])
  useEffect(() => { cargar() }, [cargar])
  const api = async (m, q, body) => { setBusy(true); await fetch('/api/obras-ppto' + (q || ''), { method: m, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }); setBusy(false); cargar() }
  const base = v => (v.placas || 0) + (v.meca || 0)
  const calc = o => {
    const fs = ventas.filter(v => String(v.ppto || '') === String(o.numero)).sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''))
    const total = parseFloat(o.total) || 0
    const fact = fs.reduce((a, v) => a + base(v), 0), costo = fs.reduce((a, v) => a + (v.costo || 0), 0), mo = fs.reduce((a, v) => a + (v.moAlej || 0), 0)
    const ag = o.socio === 'AGUSTIN'
    const utilHoy = fs.reduce((a, v) => a + gananciaDe(v), 0)
    const utilProy = ag ? (total - costo - mo) * 0.5 : total - costo - mo - fs.reduce((a, v) => a + (v.alfredo || 0), 0)
    const cComIva = fs.reduce((a, v) => a + civaDe(v), 0), cob = fs.reduce((a, v) => a + cobPara(v.fac, cobros), 0)
    return { fs, total, fact, costo, mo, utilHoy, utilProy, pct: total ? fact / total * 100 : 0, mg: total ? utilProy / total * 100 : 0, saldo: cComIva - cob }
  }
  const sinAsignar = ventas.filter(v => /OBRA/.test(v.modal) && !v.ppto && v.placas > 0 && (v.fecha || '') >= '2026-01-01').sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
  const guardar = async () => {
    const f = form
    if (!f.numero || !(parseFloat(f.total) > 0)) return alert('Poné el número del presupuesto y el total s/IVA.')
    if (f.id) await api('PUT', '?id=' + f.id, f); else await api('POST', '', f)
    setForm(null)
  }
  const filas = lista.map(o => ({ o, c: calc(o) })).sort((a, b) => b.c.total - a.c.total)
  const T = filas.reduce((s, x) => ({ total: s.total + x.c.total, util: s.util + x.c.utilProy }), { total: 0, util: 0 })
  return (
    <div>
      <div style={{ ...S.metrics, marginBottom: 10 }}>
        {[['Obras cargadas', String(lista.length)], ['Presupuestado s/IVA', fmt(T.total)], ['Utilidad proyectada', fmt(T.util), T.util >= 0 ? '#3B6D11' : '#A32D2D'], ['Margen proyectado', (T.total ? (T.util / T.total * 100).toFixed(1) : 0) + '%']].map(([l, v, c]) => (
          <div key={l} style={S.metric}><div style={S.metricLabel}>{l}</div><div style={{ ...S.metricVal, ...(c ? { color: c } : {}) }}>{v}</div></div>
        ))}
      </div>
      <button style={S.btnPrimary} onClick={() => setForm({ numero: '', cliente: '', obra: '', total: '', socio: 'ALEJANDRO' })}>+ Agregar presupuesto de obra</button>
      {form && (
        <div style={{ ...S.card, border: '1px solid #171D80', marginTop: 10 }}>
          <div style={S.cardTitle}>{form.id ? 'Editar' : 'Nuevo'} presupuesto de obra</div>
          {[['numero', 'N.º de presupuesto', '11572'], ['cliente', 'Cliente', 'Proarquitectos'], ['obra', 'Obra', 'Farmatodo San Martín'], ['total', 'Total presupuestado s/IVA', '114000000']].map(([k, l, ph]) => (
            <div key={k} style={{ marginBottom: 8 }}><div style={S.metricLabel}>{l}</div><input style={S.input} type={k === 'total' ? 'number' : 'text'} value={form[k] || ''} placeholder={ph} disabled={k === 'numero' && !!form.id} onChange={e => setForm({ ...form, [k]: e.target.value })} /></div>
          ))}
          <div style={{ marginBottom: 8 }}><div style={S.metricLabel}>Quién la ejecuta</div><select style={S.input} value={form.socio} onChange={e => setForm({ ...form, socio: e.target.value })}><option value="ALEJANDRO">Alejandro</option><option value="AGUSTIN">Agustín (50/50)</option></select></div>
          <div style={{ display: 'flex', gap: 8 }}><button style={S.btnPrimary} disabled={busy} onClick={guardar}>Guardar</button><button style={S.btn} onClick={() => setForm(null)}>Cancelar</button></div>
        </div>
      )}
      {filas.map(({ o, c }) => (
        <div key={o.id} style={{ ...S.card, marginTop: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, cursor: 'pointer' }} onClick={() => setAbierta(abierta === o.id ? null : o.id)}>
            <div><b>{o.cliente}</b> <span style={{ color: '#888', fontSize: 12 }}>· Ppto {o.numero} · {o.socio === 'AGUSTIN' ? 'Agustín' : 'Alejandro'}</span><div style={{ fontSize: 12, color: '#666' }}>{o.obra}</div></div>
            <div style={{ textAlign: 'right' }}><b>{fmt(c.total)}</b><div style={{ fontSize: 12, color: c.utilProy >= 0 ? '#3B6D11' : '#A32D2D', fontWeight: 600 }}>Utilidad {fmt(c.utilProy)} · {c.mg.toFixed(0)}%</div></div>
          </div>
          <div style={{ height: 6, background: '#eee', borderRadius: 3, margin: '8px 0 4px' }}><div style={{ height: 6, width: Math.min(100, c.pct) + '%', background: '#171D80', borderRadius: 3 }} /></div>
          <div style={{ fontSize: 12, color: '#555' }}>Facturado {fmt(c.fact)} ({c.pct.toFixed(0)}%) · Falta facturar {fmt(Math.max(0, c.total - c.fact))} · Saldo por cobrar c/IVA {fmt(c.saldo)}</div>
          {abierta === o.id && (
            <div style={{ marginTop: 10 }}>
              <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                Costo de placas <b>{fmt(c.costo)}</b> · Mano de obra <b>{fmt(c.mo)}</b><br />
                Utilidad de lo facturado hasta hoy <b>{fmt(c.utilHoy)}</b> · Utilidad proyectada al 100% <b>{fmt(c.utilProy)}</b>
              </div>
              <div style={{ margin: '8px 0', fontSize: 13, fontWeight: 600 }}>Facturas de esta obra</div>
              {c.fs.map(v => (
                <div key={v.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, padding: '4px 0', borderBottom: '1px solid #eee' }}>
                  <span><b>{v.fac}</b> · {fmtF(v.fecha)} · {fmt(base(v))}{v.costo > 0 ? ' · placas ' + fmt(v.costo) : ''}{v.moAlej > 0 ? ' · MO ' + fmt(v.moAlej) : ''}</span>
                  <button style={S.btnDanger} title="Sacar de esta obra" onClick={() => onUpdate(v.id, { ppto: '' })}>×</button>
                </div>
              ))}
              {!c.fs.length && <div style={{ fontSize: 12, color: '#888' }}>Todavía no hay facturas asignadas.</div>}
              <select style={{ ...S.input, marginTop: 8 }} value="" onChange={e => e.target.value && onUpdate(e.target.value, { ppto: o.numero })}>
                <option value="">➕ Asignar una factura a esta obra…</option>
                {sinAsignar.map(v => <option key={v.id} value={v.id}>{v.fac} · {v.cliente.slice(0, 22)} · {fmtF(v.fecha)} · {fmt(base(v))}</option>)}
              </select>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
                <FacturaPdfBtn fac={'P' + String(o.numero).replace(/\W/g, '_')} lab="presupuesto" />
                <button style={S.btnSm} onClick={() => setForm({ ...o })}>✏️ Editar</button>
                <button style={S.btnDanger} onClick={() => confirm('¿Borrar el presupuesto ' + o.numero + '? Las facturas quedan, pero sin obra asignada.') && api('DELETE', '?id=' + o.id)}>Borrar</button>
              </div>
            </div>
          )}
        </div>
      ))}
      {!filas.length && <div style={S.empty}>Todavía no hay obras. Agregá un presupuesto y asignale sus facturas.</div>}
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
  const [vista, setVista] = useState('RANKING')
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {[['RANKING', 'Ranking y reactivación'], ['SALDOS', 'Saldos']].map(([k, t]) => <button key={k} style={{ ...S.btnSm, ...(vista === k ? { background: '#171D80', color: '#fff', borderColor: '#171D80' } : {}) }} onClick={() => setVista(k)}>{t}</button>)}
      </div>
      {vista === 'RANKING' ? <RankingClientes ventas={ventas} /> : <ClientesSaldos ventas={ventas} cobros={cobros} />}
    </div>
  )
}
function RankingClientes({ ventas }) {
  const [solo, setSolo] = useState('TODOS')
  const [mas, setMas] = useState(false)
  const mapa = {}
  ventas.forEach(v => {
    const k = (v.cliente || '').trim(); if (!k || !v.fecha) return
    const m = mapa[k] || (mapa[k] = { n: 0, siva: 0, ult: '', ini: v.fecha, prim: v.fecha })
    m.n++; m.siva += sivaDe(v); if (v.fecha > m.ult) m.ult = v.fecha; if (v.fecha < m.prim) m.prim = v.fecha
  })
  // ritmo propio: dias promedio entre compras (si tiene 3+ compras); si la ultima compra supera 1,5x su ritmo => toca escribirle
  const ritmoDe = m => m.n >= 3 ? Math.max(15, Math.round((Date.parse(m.ult) - Date.parse(m.prim)) / 86400000 / (m.n - 1))) : null
  const filas = Object.entries(mapa).map(([c, m]) => ({ c, ...m, dias: diasDesde(m.ult), ticket: m.siva / m.n, ritmo: ritmoDe(m) }))
    .map(r => ({ ...r, est: r.dias > 180 ? 'DORMIDO' : (r.ritmo ? r.dias > r.ritmo * 1.5 : r.dias > 60) ? 'REACTIVAR' : 'ACTIVO' }))
    .sort((a, b) => b.siva - a.siva)
  const total = filas.reduce((s, r) => s + r.siva, 0)
  const cnt = e => filas.filter(r => r.est === e).length
  const vis = filas.filter(r => solo === 'TODOS' || r.est === solo)
  const lista = mas ? vis : vis.slice(0, 25)
  let acum = 0; const top = filas.filter(r => { acum += r.siva; return acum - r.siva < total * 0.8 }).length
  const bdg = { ACTIVO: S.badgeOk, REACTIVAR: S.badgeWarn, DORMIDO: S.badgeDanger }
  return (
    <div>
      <div style={S.metrics}>
        <div style={S.metric}><div style={S.metricLabel}>Clientes</div><div style={S.metricVal}>{filas.length}</div></div>
        <div style={S.metric}><div style={S.metricLabel}>Activos</div><div style={{ ...S.metricVal, color: '#3B6D11' }}>{cnt('ACTIVO')}</div></div>
        <div style={{ ...S.metric, background: '#FAEEDA' }}><div style={S.metricLabel}>Para reactivar</div><div style={S.metricVal}>{cnt('REACTIVAR')}</div><div style={{ fontSize: 11, color: '#888' }}>pasaron su ritmo de compra</div></div>
        <div style={S.metric}><div style={S.metricLabel}>Dormidos</div><div style={S.metricVal}>{cnt('DORMIDO')}</div><div style={{ fontSize: 11, color: '#888' }}>+180 días</div></div>
        <div style={S.metric}><div style={S.metricLabel}>80% de la facturación</div><div style={S.metricVal}>{top}</div><div style={{ fontSize: 11, color: '#888' }}>clientes</div></div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {['TODOS', 'ACTIVO', 'REACTIVAR', 'DORMIDO'].map(x => <button key={x} style={{ ...S.btnSm, ...(solo === x ? { background: '#171D80', color: '#fff', borderColor: '#171D80' } : {}) }} onClick={() => setSolo(x)}>{x === 'TODOS' ? 'Todos' : x === 'ACTIVO' ? 'Activos' : x === 'REACTIVAR' ? 'Reactivar' : 'Dormidos'}</button>)}
      </div>
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{['#', 'CLIENTE', 'COMPRAS', 'S/IVA TOTAL', 'TICKET PROM.', 'ÚLTIMA COMPRA', 'ESTADO', ''].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
          <tbody>
            {!lista.length && <tr><td colSpan={8} style={S.empty}>Sin clientes.</td></tr>}
            {lista.map((r, i) => (
              <tr key={r.c} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={S.td}>{filas.indexOf(r) + 1}</td>
                <td style={{ ...S.td, fontWeight: 600 }}>{r.c}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{r.n}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(r.siva)}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(r.ticket)}</td>
                <td style={S.td}>{fmtF(r.ult)} <span style={{ color: '#888', fontSize: 11 }}>({r.dias} d{r.ritmo ? ' · compra cada ~' + r.ritmo : ''})</span></td>
                <td style={S.td}><span style={bdg[r.est]}>{r.est === 'ACTIVO' ? 'Activo' : r.est === 'REACTIVAR' ? 'Reactivar' : 'Dormido'}</span></td>
                <td style={S.td}>{r.est !== 'ACTIVO' && !SOLO_LECTURA && <button style={S.btnSm} onClick={() => window.open('https://wa.me/?text=' + encodeURIComponent(`Hola ${r.c.split(' ')[0]}! ¿Cómo andás? Hace un tiempo que no hablamos y quería saber cómo vienen tus proyectos. Tenemos stock de los colores clásicos (Silver, Negro, Blanco, Grafito) y nuevos ingresos en camino. ¿Tenés algo para cotizar? Te armo el presupuesto hoy mismo 🙌\nMarcos, Alucoworld`), '_blank')}>💬 Escribir</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {vis.length > 25 && <div style={{ textAlign: 'center', marginTop: 10 }}><button style={S.btn} onClick={() => setMas(!mas)}>{mas ? 'Ver menos' : 'Ver los ' + vis.length}</button></div>}
    </div>
  )
}
function ClientesSaldos({ ventas, cobros }) {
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

// ===================== PRESUPUESTOS (armado, PDF y seguimiento) =====================
const CARTA = [
  ['Silver Brushed', '1008030', '#b7babd'], ['Bright Silver', '1008002', '#c9ccd0'], ['Grafito', '1006001', '#4a4d52'], ['Bronce', '1006017', '#7a5a45'], ['Dorado', '1008006', '#c6a55a'],
  ['Símil Espejo', '1008033', '#dfe3e6'], ['Blanco', '1006015', '#f4f4f2'], ['Negro', '1008014', '#15161a'], ['Símil Madera Camelia', '1001235', '#c79a6a'], ['Símil Madera Oak', '1006042', '#a9773f'],
  ['Azul', '1008009', '#1f3d8a'], ['Rojo', '1008007', '#c4161c'], ['Naranja', '1008024', '#f07d14'], ['Amarillo', '1008011', '#f2c300'], ['Verde', '1008008', '#2f8f3e'],
]
const HEX_COD = { ...Object.fromEntries(CARTA.map(c => [c[1], c[2]])), '201235': '#c79a6a', '1008001': '#d0d3d6' }
const hexDe = cod => String(cod || '').split(/[-+]/).map(p => HEX_COD[p.trim()] || '#cfd2d6')
const rgbDe = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16))
const PPTO_TC = 1655
const PPTO_PAGO = 'Contado · Transferencia · Echeq al día'
const costoPlaca = (nombre, cod) => /madera|camelia|brush/i.test((nombre || '') + ' ' + (cod || '')) ? 22 : 20   // USD/m2: Madera Clara y Silver Brush cuestan 10% mas
const pptoCalc = p => {
  const dolar = parseFloat(p.dolar) || 0
  const items = (p.items || []).map(it => {
    const placas = parseFloat(it.placas) || 0, usd = parseFloat(it.usd) || 0
    const m2 = placas * (String(it.codigo) === '1008033' ? 6.1 : 7.5)
    return { ...it, placas, usd, m2, pm2: usd * dolar, importe: m2 * usd * dolar }
  })
  const sub = items.reduce((s, i) => s + i.importe, 0)
  const desc = sub * (parseFloat(p.descPct) || 0) / 100
  const neto = sub - desc, iva = neto * .21
  return { items, sub, desc, neto, iva, total: neto + iva }
}
const validoHasta = p => { const d = new Date((p.fecha || hoy()) + 'T12:00:00'); d.setDate(d.getDate() + (parseInt(p.validez) || 1)); return d.toISOString().slice(0, 10) }
const diasDesde = f => f ? Math.floor((Date.now() - new Date(f + 'T12:00:00').getTime()) / 864e5) : 0
const PO_PAGO = ['60% al confirmar el presupuesto.', '30% al inicio del procesado del material en el taller.', '10% al finalizar.']
const PO_NOTAS = ['No incluye medios de elevación.', 'Las medidas cotizadas son según plano; toda diferencia será facturada.']
const PO_DESC = 'Replanteo de obra e instalación — Aluminio compuesto Alucoworld, color a definir.\nMontaje de estructura de alineación — Mecanizado (corte y routeado).'
const esObra = p => p && p.tipo === 'OBRA'
const obraCalc = p => {
  const tc = parseFloat(p.dolar) || 0, pl = parseFloat(p.placas) || 0, usd = parseFloat(p.usd) || 0, m2 = parseFloat(p.m2) || 0, mo = parseFloat(p.moM2) || 0
  const material = pl * 7.5 * usd * tc, manoObra = m2 * mo
  const items = []
  if (material > 0 && manoObra > 0) { items.push({ concepto: 'Ítem 1 · Material: ' + pl + ' placa' + (pl === 1 ? '' : 's') + ' de aluminio compuesto (' + (pl * 7.5).toLocaleString('es-AR') + ' m²)', monto: material }); items.push({ concepto: 'Ítem 2 · Mano de obra, mecanizado y estructura (' + m2 + ' m²)', monto: manoObra }) }
  const suma = material + manoObra
  const fijo = parseFloat(p.totalFijo) || 0
  const neto = fijo > 0 ? fijo : suma
  return { items, material, manoObra, neto, iva: neto * .21, total: neto * 1.21, discriminado: items.length === 2 && !(fijo > 0) }
}
const presTotal = p => esObra(p) ? obraCalc(p).total : pptoCalc(p).total
async function logoOscuro() {
  try {
    const img = new Image(); img.src = '/logo-blanco.png'; await img.decode()
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight
    const x = c.getContext('2d'); x.drawImage(img, 0, 0)
    const im = x.getImageData(0, 0, c.width, c.height), d = im.data
    for (let k = 0; k < d.length; k += 4) { d[k] = 17; d[k + 1] = 18; d[k + 2] = 20 }
    x.putImageData(im, 0, 0)
    return { url: c.toDataURL('image/png'), w: c.width, h: c.height }
  } catch { return null }
}

const leerArchivo = f => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f) })
const abrirFacturaPdf = async fac => {
  const d = await fetch('/api/factura-pdf?fac=' + encodeURIComponent(fac), { cache: 'no-store' }).then(r => r.json()).catch(() => null)
  if (!d) return alert('Todavía no adjuntaste ese PDF.')
  const b = await (await fetch(d.data)).blob(); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = d.name || ('Factura ' + fac + '.pdf'); a.click()
}
function FacturaPdfBtn({ fac, lab = 'factura' }) {
  const [tiene, setTiene] = useState(null)
  useEffect(() => { let vivo = true; fetch('/api/factura-pdf?fac=' + encodeURIComponent(fac), { cache: 'no-store' }).then(r => r.json()).then(d => vivo && setTiene(!!d)).catch(() => vivo && setTiene(false)); return () => { vivo = false } }, [fac])
  const subir = async e => {
    const f = e.target.files?.[0]; e.target.value = ''
    if (!f) return
    if (f.size > 3000000) return alert('El PDF pesa más de 3 MB. Probá con uno más liviano.')
    const data = await leerArchivo(f)
    const r = await fetch('/api/factura-pdf?fac=' + encodeURIComponent(fac), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name, data }) })
    if (r.ok) setTiene(true); else alert('No se pudo guardar el PDF.')
  }
  if (tiene === null) return null
  return tiene ? (
    <>
      <button style={S.btnSm} onClick={() => abrirFacturaPdf(fac)}>🧾 {lab === 'factura' ? 'Factura PDF' : 'Ver presupuesto PDF'}</button>
      <label style={{ ...S.btnSm, cursor: 'pointer' }}>↻<input type="file" accept="application/pdf" style={{ display: 'none' }} onChange={subir} /></label>
    </>
  ) : (
    <label style={{ ...S.btnSm, cursor: 'pointer' }}>📎 Adjuntar {lab}<input type="file" accept="application/pdf" style={{ display: 'none' }} onChange={subir} /></label>
  )
}

function SubirFacturas({ ventas }) {
  const [msg, setMsg] = useState('')
  const subir = async e => {
    const fs = [...(e.target.files || [])]; e.target.value = ''
    if (!fs.length) return
    const ok = [], mal = []
    for (const f of fs) {
      const m = /(?:FA|FC|NC)?[-_ ]*\d[-_ ]+0*(\d{3,5})(?!\d)/i.exec(f.name) || /0002-0*(\d{3,5})/.exec(f.name)
      const fac = m && m[1]
      if (!fac || f.size > 3000000 || !/pdf$/i.test(f.name)) { mal.push(f.name); continue }
      const data = await leerArchivo(f)
      const r = await fetch('/api/factura-pdf?fac=' + fac, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: f.name, data }) })
      if (r.ok) ok.push(fac + (ventas.some(v => String(v.fac) === fac) ? '' : ' (sin venta cargada todavía)')); else mal.push(f.name)
    }
    setMsg((ok.length ? '✓ Guardadas: ' + ok.join(', ') + '. ' : '') + (mal.length ? '✗ No pude leer el número o pesa más de 3 MB: ' + mal.join(', ') : ''))
  }
  return (
    <div style={{ marginBottom: 10 }}>
      <label style={{ ...S.btn, cursor: 'pointer', display: 'inline-block' }}>📎 Subir facturas PDF (varias juntas)<input type="file" multiple accept="application/pdf" style={{ display: 'none' }} onChange={subir} /></label>
      {msg && <div style={{ fontSize: 12, marginTop: 6, color: '#444' }}>{msg}</div>}
    </div>
  )
}

const REM_IVA = ['Resp. Inscripto', 'Resp. Monotributo', 'Exento', 'No Responsable', 'Cons. Final']
function remitoDetalle(v, r) {
  const L = []
  ;(v.lineas || []).filter(l => l.combo || l.cant).forEach(l => {
    const col = l.color || (l.desc || COMBOS.find(c => c[0] === l.combo)?.[1] || '').replace(/^ACM /, '')
    L.push((parseFloat(l.cant) || 0) + ' placas ' + col.replace(/ - /g, '/') + (r.lado ? ', cuidar lado ' + r.lado.toUpperCase() : '') + (r.sector ? ' (' + r.sector + ')' : ''))
  })
  return L
}
async function pdfRemito(v, r = {}) {
  const { jsPDF } = await import('jspdf')
  const d = new jsPDF({ unit: 'pt', format: 'a4' }), k = 595.28 / 661
  const X = n => n * k
  const rr = (x1, y1, x2, y2, rad = 14) => d.roundedRect(X(x1), X(y1), X(x2 - x1), X(y2 - y1), rad * k, rad * k)
  const T = (t, x, y, sz = 9, st = 'normal', al = 'left') => { d.setFont('helvetica', st); d.setFontSize(sz); d.text(String(t), X(x), X(y), { align: al }) }
  d.setTextColor(20); d.setDrawColor(20); d.setLineWidth(0.9)
  rr(35, 30, 627, 172); d.line(X(332), X(30), X(332), X(172))
  try { const img = new Image(); img.src = '/logo-remito.png'; await img.decode(); d.addImage(img, 'PNG', X(58), X(42), X(230), X(48)) } catch {}
  d.setFillColor(20); d.roundedRect(X(313), X(33), X(38), X(36), 4, 4, 'F'); d.setTextColor(255); T('R', 332, 62, 26, 'bold', 'center'); d.setTextColor(20); T('Cód. Nº91', 332, 78, 5.5, 'normal', 'center')
  T('ACM IMPORT S.R.L.', 172, 116, 8.5, 'bold', 'center')
  T('VUELTA DE OBLIGADO 1715 1º B', 172, 137, 7, 'normal', 'center'); T('(1426) - Cdad. Aut. de Bs. As.', 172, 149, 7, 'normal', 'center')
  T('IVA RESPONSABLE INSCRIPTO', 172, 164, 7, 'normal', 'center')
  T('REMITO', 389, 46, 11, 'bold'); T('Documento no Válido como factura', 448, 46, 6.5, 'bold')
  T('Nº 00003 - ' + (r.numero || ''), 389, 76, 10)
  const f = /^(\d{4})-(\d{2})-(\d{2})/.exec(r.fecha || v.fecha || '')
  T('FECHA:', 389, 118, 8); d.setLineDashPattern([1, 1.5], 0); d.line(X(440), X(118), X(557), X(118)); d.setLineDashPattern([], 0)
  T(f ? f[3] + '-' + f[2] + '-' + f[1] : '', 498, 113, 13, 'normal', 'center')
  T('CUIT: 30-71728763-7', 389, 141, 6.8); T('ING. BRUTOS: 30-71728763-7', 389, 151, 6.8); T('INICIO DE ACT.: 24/08/21', 389, 161, 6.8)
  rr(35, 178, 627, 252)
  T('Señor/es:', 50, 208, 8.5); T(v.cliente || '', 128, 208, 12); T('Domicilio:', 50, 240, 8.5); T(r.domicilio || '', 128, 240, 10.5)
  rr(35, 254, 627, 314)
  d.setFillColor(20); d.roundedRect(X(45), X(261), X(26), X(18), 6, 6, 'F'); d.setTextColor(255); T('IVA', 58, 274, 8, 'bold', 'center'); d.setTextColor(20)
  const op = [[84, 268, 0], [84, 283, 1], [190, 268, 2], [190, 283, 3], [293, 283, 4]]
  const sel = Math.max(0, REM_IVA.indexOf(r.iva || 'Resp. Inscripto'))
  const nom = ['Resp. Inscripto', 'Resp. Monotributo', 'Exento', 'No Responsable', 'Cons. Final']
  op.forEach(([x, y, i]) => { d.setLineWidth(0.6); d.circle(X(x), X(y), X(4.5)); if (i === sel) { d.setFillColor(20); d.circle(X(x), X(y), X(2.5), 'F') }; T(nom[i], x + 11, y + 3, 7.5) })
  d.setLineWidth(0.6); d.circle(X(293), X(268), X(4.5))
  T('CUIT:', 378, 266, 8); T(r.cuit || '', 383, 284, 10.5)
  d.setLineWidth(0.6); d.line(X(45), X(294), X(608), X(294))
  T('REMITIMOS A UD(S) LO SIGUIENTE', 330, 307, 8.5, 'bold', 'center')
  d.setLineWidth(0.9); rr(35, 318, 627, 335, 8)
  T('Artículo', 48, 329, 7.5, 'bold'); T('Cant.', 132, 329, 7.5, 'bold'); T('DETALLE', 300, 329, 7.5, 'bold')
  let y = 368
  remitoDetalle(v, r).forEach(t => { T(t, 65, y, 11.5); y += 20 })
  if (r.ref) { T(r.ref, 65, y, 8.5); y += 26 } else y += 6
  if (r.retira) { T('RETIRA: ' + r.retira.toUpperCase() + (r.dni ? ' - DNI ' + r.dni : ''), 65, y, 11.5, 'bold'); y += 18 }
  if (r.vehiculo) T('Vehículo: ' + r.vehiculo, 65, y, 9.5)
  d.setLineWidth(1.1); d.line(X(35), X(803), X(627), X(803)); d.setLineWidth(0.6)
  T('Transportista:', 38, 822, 7.5); T(r.transporta || (r.retira ? 'Retira ' + r.retira + (r.patente ? ' (' + r.patente + ')' : '') : ''), 103, 822, 9)
  T('Recibí Conforme:', 393, 819, 7.5)
  d.line(X(38), X(852), X(246), X(852)); d.line(X(282), X(862), X(407), X(862)); d.line(X(460), X(862), X(614), X(862))
  T('Firma', 345, 874, 7.5, 'normal', 'center'); T('Aclaración', 537, 874, 7.5, 'normal', 'center')
  d.setLineWidth(0.9); rr(35, 882, 627, 914, 8)
  d.setLineWidth(0.6); d.rect(X(45), X(888), X(34), X(16)); T('D@D', 62, 898, 7, 'bold', 'center')
  T('Imprenta: D@D Impresiones de Diego L. Tello  C.U.I.T.: 20-21470091-4', 92, 891, 5.6)
  T('Hab. Mun. Exp.: 3568034/2018  Num.: 00003-00000151 al 00003-00000250  Fecha de Impresión: Diciembre, 2026', 92, 899, 5.6)
  T('ORIGINAL ( Blanco ) - DUPLICADO ( Color)', 92, 907, 5.6)
  T('CAI: 52497221656306', 606, 893, 7, 'normal', 'right'); T('Vto: 03/12/2027', 606, 908, 9, 'bold', 'right')
  return d.output('blob')
}
const bajarRemito = async (v, r) => { const blob = await pdfRemito(v, r || v.remito || {}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'Remito ' + String(v.cliente || '').slice(0, 30) + ' ' + (v.fac || '') + '.pdf'; a.click() }

function RemitoModal({ v, ventas, onClose, onSave }) {
  const ant = (ventas || []).filter(x => x.cliente === v.cliente && x.remito && x.id !== v.id).pop()?.remito || {}
  const [r, setR] = useState({ fecha: v.fecha, iva: 'Resp. Inscripto', ref: 'Ref.: Factura A 0002-0000' + String(v.fac).padStart(4, '0'), domicilio: ant.domicilio, cuit: ant.cuit, ...(v.remito || {}) })
  const set = (k, x) => setR(p => ({ ...p, [k]: x }))
  const fld = (k, lab, ph, type) => <div style={{ marginBottom: 8 }}><div style={S.metricLabel}>{lab}</div><input style={S.input} type={type || 'text'} value={r[k] || ''} placeholder={ph || ''} onChange={e => set(k, e.target.value)} /></div>
  return (
    <div style={{ ...S.card, border: '1px solid #171D80' }}>
      <div style={S.cardTitle}>Remito · {v.cliente} · fac {v.fac}</div>
      <div style={{ fontSize: 12, color: '#666', marginBottom: 8 }}>{remitoDetalle(v, r).join(' · ') || 'Esta venta no tiene placas cargadas.'}</div>
      {fld('numero', 'N.º de remito (el que está impreso en la hoja)', '00000151')}
      {fld('fecha', 'Fecha', '', 'date')}
      {fld('domicilio', 'Domicilio del cliente', 'Av. Belgrano 2280, CABA')}
      {fld('cuit', 'CUIT del cliente', '30-00000000-0')}
      <div style={{ marginBottom: 8 }}><div style={S.metricLabel}>Condición de IVA</div><select style={S.input} value={r.iva} onChange={e => set('iva', e.target.value)}>{REM_IVA.map(o => <option key={o}>{o}</option>)}</select></div>
      {fld('lado', 'Cuidar lado (color)', 'Azul')}
      {fld('sector', 'Sector del depósito', 'Sector B1')}
      {fld('ref', 'Referencia', 'Ref.: Factura A 0002-… / Orden de compra …')}
      {fld('retira', 'Retira (nombre y apellido)', 'Morassi Nahuel')}
      {fld('dni', 'DNI', '40.252.087')}
      {fld('vehiculo', 'Vehículo', 'Iveco Tector')}
      {fld('patente', 'Patente', 'AI484RH')}
      <div style={{ display: 'flex', gap: 8 }}>
        <button style={S.btnPrimary} onClick={async () => { const x = { ...r, vehiculo: r.vehiculo && r.patente ? r.vehiculo + ' - Patente ' + r.patente : r.vehiculo }; await onSave(v, r); bajarRemito(v, x) }}>Guardar y bajar PDF</button>
        <button style={S.btn} onClick={onClose}>Cerrar</button>
      </div>
    </div>
  )
}

async function pdfPresupuesto(p) {
  const { jsPDF } = await import('jspdf')
  const d = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = 595, H = 842, L = 40, R = W - 40
  const c = pptoCalc(p)
  const n0 = x => '$ ' + Math.round(x || 0).toLocaleString('es-AR')
  const n1 = x => (x || 0).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
  const col = (h) => { const [r, g, b] = rgbDe(h); return [r, g, b] }
  const logo = await logoOscuro()
  if (logo) d.addImage(logo.url, 'PNG', L, 28, 62, 62 * logo.h / logo.w)
  d.setTextColor(209, 0, 21); d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.text('PRESUPUESTO DE MATERIAL', R, 40, { align: 'right', charSpace: 1 })
  d.setTextColor(17, 18, 20); d.setFontSize(22); d.text('N.º ' + p.numero, R, 66, { align: 'right' })
  d.setDrawColor(227, 229, 233); d.setLineWidth(0.8); d.line(L, 86, R, 86); d.setDrawColor(209, 0, 21); d.setLineWidth(1.6); d.line(L, 86, L + 40, 86)
  // datos
  let y = 98
  d.setFillColor(244, 245, 247); d.rect(L, y, R - L, 58, 'F')
  const lab = (x, t, v, v2) => { d.setFont('helvetica', 'bold'); d.setFontSize(6.5); d.setTextColor(150); d.text(t, x, y + 16, { charSpace: 0.8 }); d.setFont('helvetica', 'bold'); d.setFontSize(10); d.setTextColor(17); d.text(d.splitTextToSize(v || '-', 160)[0], x, y + 31); if (v2) { d.setFont('helvetica', 'normal'); d.setFontSize(8.5); d.setTextColor(90); d.text(v2, x, y + 44) } }
  lab(L + 14, 'CLIENTE', p.cliente, p.telefono ? 'Tel. ' + p.telefono : '')
  lab(L + 200, 'FECHA', fmtF(p.fecha || hoy()))
  lab(L + 290, 'VÁLIDO HASTA', fmtF(validoHasta(p)))
  lab(L + 390, 'RETIRO', 'Depósito San Andrés')
  y += 58 + 26
  // tabla
  const cols = { prod: L, cod: L + 232, pl: L + 322, m2: L + 362, pm2: L + 442, imp: R }
  d.setFont('helvetica', 'bold'); d.setFontSize(6.6); d.setTextColor(150)
  d.text('PRODUCTO', cols.prod, y, { charSpace: 0.7 }); d.text('CÓDIGO', cols.cod, y, { charSpace: 0.7 })
  d.text('PLACAS', cols.pl, y, { align: 'right', charSpace: 0.7 }); d.text('M²', cols.m2, y, { align: 'right', charSpace: 0.7 })
  d.text('PRECIO / M²', cols.pm2, y, { align: 'right', charSpace: 0.7 }); d.text('IMPORTE', cols.imp, y, { align: 'right', charSpace: 0.7 })
  y += 7; d.setDrawColor(17); d.setLineWidth(0.6); d.line(L, y, R, y)
  c.items.forEach(it => {
    if (y > 560) { d.addPage(); y = 50 }
    y += 9
    const hs = hexDe(it.codigo)
    if (hs.length > 1) { d.setFillColor(...col(hs[0])); d.rect(L, y, 15, 30, 'F'); d.setFillColor(...col(hs[1])); d.rect(L + 15, y, 15, 30, 'F') }
    else { d.setFillColor(...col(hs[0])); d.rect(L, y, 30, 30, 'F') }
    d.setDrawColor(227, 229, 233); d.setLineWidth(0.5); d.rect(L, y, 30, 30, 'S')
    d.setFont('helvetica', 'bold'); d.setFontSize(9.5); d.setTextColor(17)
    d.text(d.splitTextToSize('Aluminio compuesto ' + (it.nombre || ''), 185)[0], L + 40, y + 12)
    d.setFont('helvetica', 'normal'); d.setFontSize(7.6); d.setTextColor(107, 114, 128)
    d.text('4 mm · lámina de aluminio 0,4 mm · pintura PVDF', L + 40, y + 25)
    d.setFontSize(9); d.setTextColor(17)
    d.text(String(it.codigo || ''), cols.cod, y + 19)
    d.text(String(it.placas), cols.pl, y + 19, { align: 'right' }); d.text(n1(it.m2), cols.m2, y + 19, { align: 'right' })
    d.text(n0(it.pm2), cols.pm2, y + 19, { align: 'right' })
    d.setFont('helvetica', 'bold'); d.text(n0(it.importe), cols.imp, y + 19, { align: 'right' })
    y += 38; d.setDrawColor(227, 229, 233); d.line(L, y, R, y)
  })
  const espejo = c.items.some(i => String(i.codigo) === '1008033')
  d.setFont('helvetica', 'normal'); d.setFontSize(7.5); d.setTextColor(150)
  d.text('Placas de 1500 × 5000 mm (7,5 m² c/u)' + (espejo ? ' · Símil Espejo 1220 × 5000 mm (6,1 m² c/u)' : '') + ' · ', L, y + 14)
  const w0 = d.getTextWidth('Placas de 1500 × 5000 mm (7,5 m² c/u)' + (espejo ? ' · Símil Espejo 1220 × 5000 mm (6,1 m² c/u)' : '') + ' · ')
  d.setFont('helvetica', 'bold'); d.text('Valores en pesos al dólar de referencia ' + n0(parseFloat(p.dolar)) + ' (BNA).', L + w0, y + 14)
  // resumen
  y += 40
  const xL = R - 210, yRes0 = y
  const fila = (t, v, rojo) => { d.setFont('helvetica', 'normal'); d.setFontSize(9.5); d.setTextColor(rojo ? 209 : 107, rojo ? 0 : 114, rojo ? 21 : 128); d.text(t, xL, y); d.setTextColor(rojo ? 209 : 17, rojo ? 0 : 17, rojo ? 21 : 17); d.text(v, R, y, { align: 'right' }); y += 6; d.setDrawColor(227, 229, 233); d.line(xL, y, R, y); y += 14 }
  if (c.desc > 0) { fila('Subtotal', n0(c.sub)); fila('Descuento comercial (' + (parseFloat(p.descPct) || 0) + '%)', '- ' + n0(c.desc), true); fila('Subtotal con descuento', n0(c.neto)) }
  else fila('Subtotal', n0(c.sub))
  fila('IVA (21%)', n0(c.iva))
  y += 4; d.setDrawColor(209, 0, 21); d.setLineWidth(1.2); d.line(xL, y - 8, xL + 30, y - 8)
  d.setFont('helvetica', 'bold'); d.setFontSize(8.5); d.setTextColor(23, 29, 128); d.text('TOTAL', xL, y + 8, { charSpace: 0.8 })
  d.setFontSize(17); d.setTextColor(17); d.text(n0(c.total), R, y + 10, { align: 'right' })
  // condiciones (a la izquierda)
  let yc = yRes0 - 10
  d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.setTextColor(23, 29, 128); d.text('CONDICIONES', L, yc, { charSpace: 0.8 }); yc += 16
  const entrega = p.corte ? 'Mínimo 7 días (con corte y routeado)' : (p.entrega || 'Inmediata')
  ;[['Entrega', entrega], ['Forma de pago', p.pago || PPTO_PAGO], ['Garantía', '10 años de color y brillo']].forEach(([a, b]) => {
    d.setFont('helvetica', 'bold'); d.setFontSize(8.5); d.setTextColor(17); d.text(a, L, yc)
    d.setFont('helvetica', 'normal'); d.setTextColor(107, 114, 128); d.text(d.splitTextToSize(b, 150), L + 88, yc); yc += 14
  })
  y = Math.max(y + 30, yc + 6)
  // complementos
  d.setFillColor(244, 245, 247); d.setDrawColor(227, 229, 233); d.setLineWidth(0.5); d.rect(L, y, R - L, 58, 'FD')
  d.setFont('helvetica', 'bold'); d.setFontSize(7); d.setTextColor(209, 0, 21); d.text('COMPLEMENTÁ TU COMPRA', L + 16, y + 18, { charSpace: 0.8 })
  d.setFontSize(10); d.setTextColor(17); d.text('Sellador de silicona 600 ml y pistola aplicadora', L + 16, y + 35)
  d.setFont('helvetica', 'normal'); d.setFontSize(8); d.setTextColor(107, 114, 128); d.text('Neutro (negro, gris, grafito, blanco) y estructural para fachadas y ACM.', L + 16, y + 48)
  d.setFont('helvetica', 'bold'); d.setFontSize(8.5); d.setTextColor(23, 29, 128); d.text('Consultá precio para tu obra', R - 16, y + 35, { align: 'right' })
  y += 58
  if (p.obs) { d.setFont('helvetica', 'normal'); d.setFontSize(8.5); d.setTextColor(60); d.text(d.splitTextToSize(p.obs, R - L), L, y + 18); y += 18 + 11 * d.splitTextToSize(p.obs, R - L).length }
  // carta de colores (al pie)
  const cols5 = 5, gap = 8, tw = (R - L - gap * (cols5 - 1)) / cols5, th = 22, rowH = th + 30
  const yCarta = H - 46 - 16 - (3 * rowH - 10) - 10
  if (y + 10 > yCarta) { d.addPage() }
  const y0 = yCarta + 10
  d.setFont('helvetica', 'bold'); d.setFontSize(6.8); d.setTextColor(154, 160, 170); d.text('COLORES EN STOCK · ENTREGA INMEDIATA', L, yCarta, { charSpace: 0.9 })
  CARTA.forEach(([nom, cod, hx], k) => {
    const r = Math.floor(k / cols5), cc = k % cols5, x = L + cc * (tw + gap), yy = y0 + r * rowH
    d.setFillColor(...col(hx)); d.rect(x, yy, tw, th, 'F'); d.setDrawColor(227, 229, 233); d.rect(x, yy, tw, th, 'S')
    d.setFont('helvetica', 'bold'); d.setFontSize(7.2); d.setTextColor(17); d.text(nom, x, yy + th + 10)
    d.setFont('helvetica', 'normal'); d.setFontSize(6.8); d.setTextColor(154, 160, 170); d.text(cod, x, yy + th + 19)
  })
  // pie
  const yf = H - 46
  d.setDrawColor(227, 229, 233); d.setLineWidth(0.8); d.line(L, yf, R, yf)
  d.setFont('helvetica', 'normal'); d.setFontSize(7.5); d.setTextColor(107, 114, 128)
  d.text('Alucoworld · Guevara 1181, CABA · Depósito: Santa Rosalía 1316, San Andrés', L, yf + 14)
  d.text('+54 9 11 4949-7885  ·  info@alucoworld.com.ar  ·  www.alucoworld.com.ar  ·  @alucoworld', L, yf + 26)
  d.setFontSize(7); d.setTextColor(154, 160, 170)
  d.text('Presupuesto expresado en pesos argentinos.', R, yf + 14, { align: 'right' }); d.text('Valor dólar a fecha de acreditación en cuenta.', R, yf + 26, { align: 'right' })
  return d.output('blob')
}

async function datosImg(url) {
  try { const b = await fetch(url).then(r => r.blob()); return await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(b) }) } catch { return null }
}
async function imgsDe(p) { try { return p.id ? await fetch('/api/presupuestos-img?id=' + p.id, { cache: 'no-store' }).then(r => r.json()) : [] } catch { return [] } }
// reduce una foto/plano a un JPEG liviano para guardarlo (max ~1100 px)
async function achicarImg(file, max = 1100, q = 0.62) {
  const url = URL.createObjectURL(file); const img = new Image(); img.src = url; await img.decode()
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight))
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0, c.width, c.height)
  URL.revokeObjectURL(url); return c.toDataURL('image/jpeg', q)
}
async function pdfObra(p, imgsExtra) {
  const { jsPDF } = await import('jspdf')
  const d = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' })
  const W = 842, H = 595, X = 42, R = W - 42, CW = 350, CL = X, CR = 450
  const c = obraCalc(p)
  const n0 = x => '$' + Math.round(x || 0).toLocaleString('es-AR')
  const logo = await logoOscuro()
  const valido = fmtF(validoHasta({ fecha: p.fecha, validez: p.validez || 7 })), fechaTxt = fmtF(p.fecha || hoy())
  // ---------- hoja 1: tapa ----------
  const [hero, t1, t2, t3, logoB] = await Promise.all(['/obra/hero.jpg', '/obra/t1.jpg', '/obra/t2.jpg', '/obra/t3.jpg', '/logo-blanco.png'].map(datosImg))
  const PX = 470
  d.setFillColor(17, 18, 20); d.rect(0, 0, W, H, 'F')
  if (hero) d.addImage(hero, 'JPEG', 0, 0, PX, H)
  try { d.setGState(new d.GState({ opacity: 0.45 })); d.setFillColor(0, 0, 0); d.rect(0, H - 70, PX, 70, 'F'); d.setGState(new d.GState({ opacity: 1 })) } catch {}
  d.setFont('helvetica', 'normal'); d.setFontSize(6.5); d.setTextColor(170, 172, 178); d.text('OBRA REALIZADA', 28, 563, { charSpace: 0.9 })
  d.setFont('helvetica', 'bold'); d.setFontSize(9); d.setTextColor(255); d.text('Edificio residencial · Balcones', 28, 577)
  const TX = PX + 36
  if (logoB) d.addImage(logoB, 'PNG', TX, 34, 60, 60 * 120 / 204)
  d.setFont('helvetica', 'normal'); d.setFontSize(8); d.setTextColor(150, 154, 162); d.text('Placas de aluminio compuesto · Desde 2015', TX, 108)
  d.setDrawColor(209, 0, 21); d.setLineWidth(2); d.line(TX, 144, TX + 20, 144)
  d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.setTextColor(200, 203, 210); d.text('PROPUESTA COMERCIAL', TX + 28, 147, { charSpace: 1.3 })
  d.setFontSize(30); d.setTextColor(255); d.text('Presupuesto', TX, 184)
  d.setFont('helvetica', 'normal'); d.setFontSize(22); d.text('N.º ' + p.numero, TX, 214)
  d.setDrawColor(55, 58, 64); d.setLineWidth(0.8); d.line(TX, 252, W - 36, 252)
  const lv = (x, y, l, v) => { d.setFont('helvetica', 'normal'); d.setFontSize(6.5); d.setTextColor(150, 154, 162); d.text(l, x, y, { charSpace: 0.9 }); d.setFont('helvetica', 'bold'); d.setFontSize(10.5); d.setTextColor(255); d.text(d.splitTextToSize(String(v || '—'), W - 36 - x)[0], x, y + 15) }
  const obraTapa = p.obraTapa || [p.obra, String(p.ubicacion || '').split('.')[0].split(' (')[0]].filter(Boolean).join(' — ')
  lv(TX, 275, 'PREPARADO PARA', p.cliente); lv(TX, 318, 'OBRA', obraTapa); lv(TX, 361, 'FECHA', fechaTxt); lv(TX + 124, 361, 'VÁLIDO HASTA', valido)
  d.setDrawColor(55, 58, 64); d.line(TX, 392, W - 36, 392)
  d.setFont('helvetica', 'normal'); d.setFontSize(6.5); d.setTextColor(150, 154, 162); d.text('ALGUNAS DE NUESTRAS OBRAS', TX, 410, { charSpace: 0.9 })
  ;[t1, t2, t3].forEach((t, k) => { if (t) d.addImage(t, 'JPEG', TX + k * 103.5, 422, 96, 108) })
  d.setDrawColor(55, 58, 64); d.line(TX, 547, W - 36, 547)
  d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.setTextColor(255); d.text('www.alucoworld.com.ar  ·  info@alucoworld.com.ar', TX, 560)
  d.setFont('helvetica', 'normal'); d.setTextColor(150, 154, 162); d.text('+54 9 11 4949-7885  ·  @alucoworld  ·  Guevara 1181, CABA', TX, 573)
  // ---------- hoja 2: presupuesto ----------
  d.addPage()
  const cabecera = () => {
    if (logo) d.addImage(logo.url, 'PNG', X, 28, 56, 56 * logo.h / logo.w)
    d.setFont('helvetica', 'bold'); d.setFontSize(8.5); d.setTextColor(17, 18, 20); d.text('Alucoworld · Placas de aluminio compuesto', R, 44, { align: 'right' })
    d.setFont('helvetica', 'normal'); d.setTextColor(107, 114, 128); d.text('Guevara 1181, CABA, Argentina', R, 57, { align: 'right' }); d.text('+54 9 11 4949-7885 · www.alucoworld.com.ar', R, 70, { align: 'right' })
    d.setDrawColor(227, 229, 233); d.setLineWidth(0.8); d.line(X, 96, R, 96); d.setDrawColor(209, 0, 21); d.setLineWidth(1.6); d.line(X, 96, X + 40, 96)
  }
  cabecera()
  // recuadro
  const y0 = 112; d.setFillColor(244, 245, 247); d.rect(X, y0, R - X, 56, 'F')
  const cab = [['CLIENTE', p.cliente, 0], ['TELÉFONO', p.telefono || '—', 180], ['E-MAIL', p.email || '—', 300], ['PRESUPUESTO N.º', p.numero, 450], ['FECHA', fmtF(p.fecha || hoy()), 560], ['VÁLIDO HASTA', fmtF(validoHasta({ fecha: p.fecha, validez: p.validez || 7 })), 650]]
  cab.forEach(([t, v, dx]) => { d.setFont('helvetica', 'bold'); d.setFontSize(6.5); d.setTextColor(150); d.text(t, X + 16 + dx, y0 + 20, { charSpace: 0.8 }); d.setFontSize(10); d.setTextColor(17, 18, 20); const lim = dx === 0 ? 160 : dx === 300 ? 140 : 100; d.text(d.splitTextToSize(String(v), lim)[0], X + 16 + dx, y0 + 38) })
  const sec = (x, y, n, t) => { d.setFont('helvetica', 'bold'); d.setFontSize(9); d.setTextColor(209, 0, 21); d.text(String(n).padStart(2, '0'), x, y); d.setFontSize(8.5); d.setTextColor(23, 29, 128); d.text(t.toUpperCase(), x + 22, y, { charSpace: 0.9 }); return y + 17 }
  const para = (txt, x, y, w, sz, rgb, bold) => { d.setFont('helvetica', bold ? 'bold' : 'normal'); d.setFontSize(sz); d.setTextColor(...rgb); const ls = d.splitTextToSize(txt, w); ls.forEach((l, k) => d.text(l, x, y + k * sz * 1.45)); return y + ls.length * sz * 1.45 }
  const INK = [17, 18, 20], GR = [107, 114, 128]
  // columna izquierda
  let yl = sec(CL, 206, 1, 'Descripción del trabajo')
  String(p.descripcion || PO_DESC).split('\n').filter(Boolean).forEach(l => { yl = para(l, CL, yl, CW, 9.2, INK) })
  yl += 8
  if (p.obra) { d.setFont('helvetica', 'bold'); d.setFontSize(9.2); d.setTextColor(...INK); d.text(p.obra, CL, yl); yl += 8 }
  const cant = []
  if (parseFloat(p.m2)) cant.push(['Total mano de obra', p.m2 + ' m²'])
  if (parseFloat(p.placas)) cant.push(['Placas de ' + (p.medida || '1,5 × 5 m'), p.placas + ' placa' + (String(p.placas) === '1' ? '' : 's')])
  cant.forEach(([a, b]) => { yl += 8; d.setFont('helvetica', 'normal'); d.setFontSize(9.2); d.setTextColor(...GR); d.text(a, CL, yl); d.setFont('helvetica', 'bold'); d.setTextColor(...INK); d.text(b, CL + CW, yl, { align: 'right' }); yl += 5; d.setDrawColor(227, 229, 233); d.setLineWidth(0.5); d.line(CL, yl, CL + CW, yl) })
  yl += 16
  String(p.notas || PO_NOTAS.join('\n')).split('\n').filter(Boolean).forEach(l => { d.setFont('helvetica', 'bold'); d.setFontSize(9); d.setTextColor(209, 0, 21); d.text('·', CL, yl); yl = para(l, CL + 8, yl, CW - 8, 8.5, GR) + 2 })
  // columna derecha
  let yr = 206
  const secs = [['Plazo de ejecución', [p.plazo || 'A definir.']], ['Ubicación de la obra', [p.ubicacion || 'A definir.']], ['Tramitación municipal', [p.tramitacion || 'Los permisos municipales y otros quedan a cargo del contratante.']], ['Forma de pago', String(p.pago || PO_PAGO.join('\n')).split('\n').filter(Boolean)]]
  secs.forEach(([t, ls], k) => { yr = sec(CR, yr, k + 2, t); ls.forEach(l => { yr = para(l, CR, yr, R - CR, 9.2, INK) }); yr += 12 })
  // items + total
  let yt = Math.max(yl, yr) + 10
  if (c.discriminado) { c.items.forEach(it => { yt += 12; d.setFont('helvetica', 'normal'); d.setFontSize(9.2); d.setTextColor(...GR); d.text(it.concepto, X + 22, yt); d.setFont('helvetica', 'bold'); d.setTextColor(...INK); d.text(n0(it.monto), R, yt, { align: 'right' }); yt += 4; d.setDrawColor(227, 229, 233); d.line(X + 22, yt, R, yt) }); yt += 14 }
  if (yt > 470) { d.addPage(); yt = 60 }
  d.setDrawColor(227, 229, 233); d.setLineWidth(0.8); d.line(X, yt, R, yt); d.setDrawColor(209, 0, 21); d.setLineWidth(1.2); d.line(X, yt, X + 40, yt)
  d.line; d.setDrawColor(227, 229, 233); d.setLineWidth(0.8); d.line(X, yt + 52, R, yt + 52)
  d.setFont('helvetica', 'bold'); d.setFontSize(10); d.setTextColor(209, 0, 21); d.text('06', X, yt + 22)
  d.setFontSize(8.5); d.setTextColor(23, 29, 128); d.text((c.discriminado ? 'TOTAL LLAVE EN MANO' : 'TOTAL PRESUPUESTO'), X + 22, yt + 22, { charSpace: 0.9 })
  d.setFont('helvetica', 'normal'); d.setFontSize(8.5); d.setTextColor(...GR)
  d.text(c.discriminado ? 'El material puede adquirirse en forma independiente (Ítem 1).' : 'Precio final por el trabajo descripto.', X + 22, yt + 38)
  d.setFont('helvetica', 'bold'); d.setFontSize(17); d.setTextColor(...INK); d.text(n0(c.neto) + ' + IVA', R, yt + 28, { align: 'right' })
  d.setFont('helvetica', 'normal'); d.setFontSize(7.5); d.setTextColor(154, 160, 170); d.text('Tipo de cambio de referencia: ' + n0(parseFloat(p.dolar)) + ' (BNA)', R, yt + 42, { align: 'right' })
  para('Todo lo no cotizado en el presente será considerado "adicional" y será facturado. El presupuesto se actualizará con el tipo de cambio BNA.', X, yt + 66, R - X, 7.5, [154, 160, 170])
  // ---------- anexo: planos / fotos del cliente ----------
  const imgs = (imgsExtra || []).filter(Boolean)
  for (let g0 = 0; g0 < imgs.length; g0 += 4) {
    const grupo = imgs.slice(g0, g0 + 4)
    d.addPage(); cabecera()
    d.setFont('helvetica', 'bold'); d.setFontSize(7.5); d.setTextColor(209, 0, 21); d.text('ANEXO', X, 122, { charSpace: 1 })
    d.setFontSize(20); d.setTextColor(17, 18, 20); d.text(p.tituloAnexo || 'Documentación del proyecto', X, 146)
    const top = 164, bot = H - 50, gap = 16, n = grupo.length, cols = n === 4 ? 2 : n, rows = Math.ceil(n / cols)
    const cw = (R - X - gap * (cols - 1)) / cols, ch = (bot - top - gap * (rows - 1)) / rows
    grupo.forEach((im, k) => {
      const r = Math.floor(k / cols), cc = k % cols, x0 = X + cc * (cw + gap), y0 = top + r * (ch + gap)
      d.setFillColor(244, 245, 247); d.setDrawColor(227, 229, 233); d.setLineWidth(0.6); d.rect(x0, y0, cw, ch, 'FD')
      let pr = { width: 4, height: 3 }; try { pr = d.getImageProperties(im) } catch {}
      const bw = cw - 28, bh = ch - 28, sc = Math.min(bw / pr.width, bh / pr.height), w = pr.width * sc, h = pr.height * sc
      d.addImage(im, 'JPEG', x0 + (cw - w) / 2, y0 + (ch - h) / 2, w, h)
    })
  }
  // pie
  const n = d.getNumberOfPages()
  for (let k = 2; k <= n; k++) { d.setPage(k); d.setFont('helvetica', 'normal'); d.setFontSize(7.5); d.setTextColor(154, 160, 170); d.text('www.alucoworld.com.ar  ·  info@alucoworld.com.ar  ·  @alucoworld', X, H - 30); d.text('Página ' + k + ' de ' + n, R, H - 30, { align: 'right' }) }
  return d.output('blob')
}
const pdfDe = async p => esObra(p) ? pdfObra(p, p._imgs || await imgsDe(p)) : pdfPresupuesto(p)

const PPTO_VACIO = () => ({ cliente: '', telefono: '', fecha: hoy(), validez: 1, dolar: PPTO_TC, entrega: 'Inmediata', corte: false, pago: PPTO_PAGO, descPct: '', obs: '', items: [{ codigo: '1008002', nombre: 'Bright Silver', placas: '', usd: '' }] })
const OBRA_VACIA = () => ({ tipo: 'OBRA', cliente: '', telefono: '', email: '', obra: '', fecha: hoy(), validez: 7, dolar: PPTO_TC, descripcion: PO_DESC, placas: '', usd: '', m2: '', moM2: '', totalFijo: '', plazo: '', ubicacion: '', tramitacion: 'Los permisos municipales y otros quedan a cargo del contratante.', pago: PO_PAGO.join('\n'), notas: PO_NOTAS.join('\n') })
const ESTADO_PPTO = { BORRADOR: ['#eee', '#555'], ENVIADO: ['#E6F1FB', '#0C447C'], GANADO: ['#EAF3DE', '#27500A'], PERDIDO: ['#FCEBEB', '#791F1F'] }

function CompletarCostos({ lista, onGuardar }) {
  const [abierto, setAbierto] = useState(false)
  const [d, setD] = useState({})
  const set = (id, k, x) => setD(p => ({ ...p, [id]: { ...(p[id] || {}), [k]: x } }))
  const guardar = async v => {
    const x = d[v.id] || {}
    const n = parseFloat(x.n), tc = parseFloat(x.tc) || 1655
    if (!(n > 0)) return alert('Poné la cantidad de placas.')
    await onGuardar(v, { costo: Math.round(n * 7.5 * (x.caro ? 22 : 20) * tc), obs: (v.obs || '') + ' | Costo placas: ' + n + ' pl. a TC ' + tc + (x.caro ? ' (+10%)' : '') })
  }
  return (
    <div style={{ ...S.card, borderColor: '#E8C48A' }}>
      <div style={{ fontSize: 13, color: '#854F0B', cursor: 'pointer' }} onClick={() => setAbierto(!abierto)}>⚠️ {lista.length} venta(s) sin costo de placas {abierto ? '▲' : '▼ tocá para completarlas'}</div>
      {abierto && lista.map(v => (
        <div key={v.id} style={{ borderTop: '1px solid #eee', marginTop: 8, paddingTop: 8 }}>
          <div style={{ fontSize: 13 }}><b>{v.fac}</b> · {v.cliente} · {fmtF(v.fecha)} · {fmt(v.placas)} s/IVA</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
            <input style={{ ...S.input, width: 90 }} type="number" placeholder="placas" value={(d[v.id] || {}).n || ''} onChange={e => set(v.id, 'n', e.target.value)} />
            <input style={{ ...S.input, width: 90 }} type="number" placeholder="TC 1655" value={(d[v.id] || {}).tc || ''} onChange={e => set(v.id, 'tc', e.target.value)} />
            <label style={{ fontSize: 12 }}><input type="checkbox" checked={!!(d[v.id] || {}).caro} onChange={e => set(v.id, 'caro', e.target.checked)} /> Madera/Brush (+10%)</label>
            <button style={S.btnSm} onClick={() => guardar(v)}>Guardar</button>
            <button style={S.btnSm} title="Sin placas: solo mano de obra o recorte" onClick={() => confirm('¿Marcar la ' + v.fac + ' sin costo de placas (solo mano de obra o recorte)?') && onGuardar(v, { costoCero: true, obs: (v.obs || '') + ' | Sin costo de placas (solo MO o recorte).' })}>Sin placas</button>
          </div>
        </div>
      ))}
    </div>
  )
}

function TabRentabilidad({ ventas, onUpdate }) {
  const [per, setPer] = useState('3M')
  const [ver, setVer] = useState('clientes')
  const [obrasP, setObrasP] = useState([])
  useEffect(() => { fetch('/api/obras-ppto', { cache: 'no-store' }).then(r => r.json()).then(setObrasP).catch(() => {}) }, [])
  const ahora = new Date()
  const desde = per === 'MES' ? hoy().slice(0, 8) + '01' : per === '3M' ? new Date(ahora.getFullYear(), ahora.getMonth() - 2, 1).toISOString().slice(0, 10) : per === 'ANIO' ? ahora.getFullYear() + '-01-01' : '0000'
  const vs = ventas.filter(v => (v.fecha || '') >= desde && v.placas > 0 && !v.sinGanancia)   // sinGanancia: facturas prestadas a un cliente de un socio
  const base = v => (v.placas || 0) + (v.meca || 0)
  const kObra = v => v.obraId || ((/(?:Ppto|Presupuesto) (\d+)/.exec(v.obs || '') || [])[1]) || ''
  const obrasConCosto = new Set(ventas.filter(v => v.costo > 0 && kObra(v)).map(kObra))
  const tieneCosto = v => v.costo > 0 || v.costoCero || (kObra(v) && obrasConCosto.has(kObra(v)))
  const conCosto = vs.filter(tieneCosto), sinCosto = vs.filter(v => !tieneCosto(v))
  const fact = conCosto.reduce((a, v) => a + base(v), 0), gan = conCosto.reduce((a, v) => a + gananciaDe(v), 0)
  const pl = conCosto.reduce((a, v) => a + placasDe(v), 0)
  const mg = x => x.fact ? x.gan / x.fact * 100 : 0
  const agrupar = kf => { const m = {}; conCosto.forEach(v => { const k = kf(v) || '—'; const o = m[k] || (m[k] = { k, fact: 0, gan: 0, pl: 0, n: 0 }); o.fact += base(v); o.gan += gananciaDe(v); o.pl += placasDe(v); o.n++ }); return Object.values(m) }
  const nomObra = v => { const o = obrasP.find(x => String(x.numero) === String(v.ppto || '')); return o ? o.cliente + ' · Ppto ' + o.numero : (/OBRA/.test(v.modal) ? '(obra sin presupuesto asignado)' : '') }
  const filas = (ver === 'obras' ? agrupar(nomObra).filter(x => x.k !== '—') : ver === 'clientes' ? agrupar(v => v.cliente) : ver === 'modalidad' ? agrupar(v => v.modal) : agrupar(v => (v.fecha || '').slice(0, 7))).sort((a, b) => ver === 'mes' ? (a.k < b.k ? 1 : -1) : b.gan - a.gan)
  const bajas = conCosto.map(v => ({ v, m: base(v) ? gananciaDe(v) / base(v) * 100 : 0 })).filter(x => x.m < 15).sort((a, b) => a.m - b.m).slice(0, 12)
  const col = m => m < 0 ? '#A32D2D' : m < 15 ? '#854F0B' : '#3B6D11'
  const chip = (k, l, cur, set) => <button key={k} style={cur === k ? S.btnPrimary : S.btn} onClick={() => set(k)}>{l}</button>
  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {chip('MES', 'Este mes', per, setPer)}{chip('3M', 'Últimos 3 meses', per, setPer)}{chip('ANIO', 'Este año', per, setPer)}{chip('TODO', 'Todo', per, setPer)}
      </div>
      <div style={S.metrics}>
        {[['Ventas s/IVA', fmt(fact)], ['Ganancia estimada', fmt(gan), gan >= 0 ? '#3B6D11' : '#A32D2D'], ['Margen', (fact ? (gan / fact * 100).toFixed(1) : 0) + '%'], ['Ganancia por placa', pl ? fmt(gan / pl) : '–'], ['Placas', pl.toLocaleString('es-AR')]].map(([l, v, c]) => (
          <div key={l} style={S.metric}><div style={S.metricLabel}>{l}</div><div style={{ ...S.metricVal, ...(c ? { color: c } : {}) }}>{v}</div></div>
        ))}
      </div>
      {sinCosto.length > 0 && <CompletarCostos lista={sinCosto} onGuardar={(v, ch) => onUpdate(v.id, ch)} />}
      <div style={{ display: 'flex', gap: 6, margin: '12px 0 8px' }}>{chip('clientes', 'Por cliente', ver, setVer)}{chip('obras', 'Por obra', ver, setVer)}{chip('modalidad', 'Por modalidad', ver, setVer)}{chip('mes', 'Por mes', ver, setVer)}</div>
      <div style={S.tableWrap}>
        <table style={S.table}>
          <thead><tr>{[ver === 'clientes' ? 'CLIENTE' : ver === 'obras' ? 'OBRA' : ver === 'modalidad' ? 'MODALIDAD' : 'MES', 'VENTAS', 'PLACAS', 'S/IVA', 'GANANCIA', 'MARGEN', '$/PLACA'].map(h => <th key={h} style={S.th}>{h}</th>)}</tr></thead>
          <tbody>
            {filas.slice(0, ver === 'clientes' ? 30 : 99).map((x, i) => (
              <tr key={x.k} style={i % 2 ? { background: '#fafafa' } : {}}>
                <td style={{ ...S.td, fontWeight: 600 }}>{x.k}</td><td style={{ ...S.td, textAlign: 'center' }}>{x.n}</td><td style={{ ...S.td, textAlign: 'center' }}>{x.pl}</td>
                <td style={{ ...S.td, textAlign: 'right' }}>{fmt(x.fact)}</td><td style={{ ...S.td, textAlign: 'right', fontWeight: 600 }}>{fmt(x.gan)}</td>
                <td style={{ ...S.td, textAlign: 'right', fontWeight: 600, color: col(mg(x)) }}>{mg(x).toFixed(1)}%</td><td style={{ ...S.td, textAlign: 'right' }}>{x.pl ? fmt(x.gan / x.pl) : '–'}</td>
              </tr>
            ))}
            {!filas.length && <tr><td colSpan={7} style={S.empty}>Sin ventas con costo en este período.</td></tr>}
          </tbody>
        </table>
      </div>
      {bajas.length > 0 && (
        <div style={{ ...S.card, marginTop: 14 }}>
          <div style={S.cardTitle}>Ventas con margen bajo (menos de 15%)</div>
          {bajas.map(({ v, m }) => <div key={v.id} style={{ fontSize: 13, padding: '4px 0', borderBottom: '1px solid #eee' }}><b>{v.fac}</b> · {v.cliente} · {fmtF(v.fecha)} · <span style={{ color: col(m), fontWeight: 600 }}>{m.toFixed(1)}%</span> ({fmt(gananciaDe(v))})</div>)}
          <div style={{ fontSize: 11, color: '#888', marginTop: 6 }}>En obras, la mano de obra y las placas van en la primera factura, así que una factura suelta puede verse baja o alta sin serlo.</div>
        </div>
      )}
      <div style={{ fontSize: 11, color: '#888', marginTop: 8 }}>Ganancia = placas + mecanizado − costo de placas − Alfredo − mano de obra de Alejandro (Obras con Agustín: 50% de placas − costo − mano de obra). Sin selladores ni flete.</div>
    </div>
  )
}

function TabPresupuestos() {
  const [lista, setLista] = useState([])
  const [f, setF] = useState(null)        // formulario abierto (nuevo o edicion)
  const [filtro, setFiltro] = useState('ABIERTOS')
  const [vista, setVista] = useState('PLACAS')
  const [pv, setPv] = useState(null)   // pasar a venta
  const [remV, setRemV] = useState(null)
  const [todasV, setTodasV] = useState([])
  const [busy, setBusy] = useState(false)
  const [vtas, setVtas] = useState([])
  const [cobs, setCobs] = useState([])
  const cargar = useCallback(async () => { try { setLista(await fetch('/api/presupuestos', { cache: 'no-store' }).then(r => r.json())) } catch {}; try { setVtas(await fetch('/api/ventas', { cache: 'no-store' }).then(r => r.json())); setCobs(await fetch('/api/cobros', { cache: 'no-store' }).then(r => r.json())) } catch {} }, [])
  useEffect(() => { cargar() }, [cargar])
  const put = async (id, body) => { if (bloqueado()) return; await fetch('/api/presupuestos?id=' + id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); cargar() }
  const guardar = async (estado) => {
    if (bloqueado()) return
    if (!f.cliente.trim()) return alert('Falta el nombre del cliente.')
    if (esObra(f)) { if (!(obraCalc(f).neto > 0)) return alert('Cargá placas + m² de mano de obra con sus precios, o un total fijo.') } else
    if (!f.items.length || f.items.some(i => !(parseFloat(i.placas) > 0) || !(parseFloat(i.usd) > 0))) return alert('Completá placas y USD/m² en cada renglón.')
    setBusy(true)
    const { _imgs, ...resto } = f
    const body = { ...resto, estado: estado || f.estado || 'BORRADOR', ...(esObra(f) ? { nImg: (_imgs || []).length } : {}) }
    let id = f.id
    if (f.id) await fetch('/api/presupuestos?id=' + f.id, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    else { const r = await fetch('/api/presupuestos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json()); id = r.id }
    if (esObra(f) && _imgs && id) await fetch('/api/presupuestos-img?id=' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imgs: _imgs }) })
    setBusy(false); setF(null); cargar()
  }
  const compartir = async (p) => {
    const blob = await pdfDe(p)
    const file = new File([blob], 'Presupuesto - ' + p.numero + ' - ' + p.cliente.replace(/[^\w ]/g, '') + '.pdf', { type: 'application/pdf' })
    if (p.estado === 'BORRADOR' || !p.estado) put(p.id, { estado: 'ENVIADO', fechaEnvio: hoy() })
    try { if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'Presupuesto ' + p.numero }); return } } catch { return }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click()
  }
  const whatsapp = p => {
    const tel = String(p.telefono || '').replace(/\D/g, '')
    const nom = p.cliente.split(' ')[0]
    const txt = p.estado === 'ENVIADO'
      ? `Hola ${nom}! ¿Cómo andás? Te escribo por el presupuesto ${p.numero}${p.obra ? ' (' + p.obra + ')' : ''} que te pasé hace unos días. ¿Pudiste verlo? Si querés ajustamos cantidades o colores, o lo vemos por llamada. Quedo atento 🙌\nMarcos, Alucoworld`
      : `Hola ${nom}! Te paso el presupuesto ${p.numero} que armamos para tu obra. Cualquier duda lo vemos por acá. ¿Lo ves y avanzamos? 🙌\nMarcos, Alucoworld`
    if (p.estado === 'ENVIADO') put(p.id, { ultSeg: hoy() })
    window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(txt), '_blank')
  }
  const abrirPv = p => setPv({ p, fac: '', facA: p.facturadoA || p.cliente, fecha: hoy(), modal: 'OBRA ALEJANDRO' })
  const confirmarPv = async () => {
    if (bloqueado()) return
    const { p, fac, facA, fecha, modal } = pv
    const nf = fac.trim()
    if (!nf) return alert('Falta el número de factura (o SB-… si va sin factura).')
    setBusy(true)
    const tc = parseFloat(p.dolar) || 0, h = { 'Content-Type': 'application/json' }
    let venta
    if (esObra(p)) {
      const c = obraCalc(p)
      venta = { id: 'v-' + nf, fac: nf, fecha, cliente: facA, modal, estado: 'PENDIENTE', entrega: '', placas: c.neto, meca: 0, costo: (parseFloat(p.placas) || 0) * 7.5 * 20 * tc, alfredo: 0, moAlej: 0, otros: 0, flete: 0, pagadoSocio: 0, obraId: String(p.numero), presupuestoTotal: c.neto, lineas: [], ppto: p.numero, obs: 'Ppto ' + p.numero + (p.obra ? ' (' + p.obra + ')' : '') + '. Falta cargar la mano de obra del socio.' }
    } else {
      const c = pptoCalc(p)
      venta = { id: 'v-' + nf, fac: nf, fecha, cliente: facA, modal: 'PLACAS', estado: 'PENDIENTE', entrega: '', placas: Math.round(c.neto), meca: 0, costo: Math.round(c.items.reduce((s, i) => s + i.placas * 7.5 * costoPlaca(i.nombre, i.codigo) * tc, 0)), alfredo: 0, moAlej: 0, otros: 0, flete: 0, pagadoSocio: 0, lineas: c.items.map(i => ({ combo: i.codigo, cant: i.placas, color: i.nombre, desc: 'ACM ' + i.nombre })), ppto: p.numero, obs: 'Ppto ' + p.numero + (facA !== p.cliente ? ' (' + p.cliente + '), facturado a ' + facA : '') + '.' }
    }
    await fetch('/api/ventas', { method: 'POST', headers: h, body: JSON.stringify(venta) })
    await fetch('/api/presupuestos?id=' + p.id, { method: 'PUT', headers: h, body: JSON.stringify({ estado: 'GANADO', fac: nf, facturadoA: facA, fechaCierre: p.fechaCierre || hoy() }) })
    setBusy(false); setPv(null); cargar()
    alert('Venta ' + nf + ' cargada en Ventas (pendiente de cobro y entrega).')
  }
  const seg = p => diasDesde(p.ultSeg || p.fechaEnvio || p.fecha)
  const totalDe = p => presTotal(p)
  const base = lista.filter(p => vista === 'TODOS' || (vista === 'OBRA') === esObra(p))
  const cuenta = t => lista.filter(p => (t === 'OBRA') === esObra(p)).length
  const abiertos = base.filter(p => p.estado === 'ENVIADO')
  const ganados = base.filter(p => p.estado === 'GANADO'), perdidos = base.filter(p => p.estado === 'PERDIDO')
  const llamar = abiertos.filter(p => seg(p) >= 10)
  const tasa = ganados.length + perdidos.length ? Math.round(100 * ganados.length / (ganados.length + perdidos.length)) : null
  const vis = base.filter(p => filtro === 'TODOS' ? true : filtro === 'ABIERTOS' ? (p.estado === 'ENVIADO' || p.estado === 'BORRADOR' || !p.estado) : p.estado === filtro)
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || '') || String(b.numero).localeCompare(String(a.numero)))
  const setItem = (i, k, v) => setF(x => ({ ...x, items: x.items.map((it, j) => j === i ? { ...it, [k]: v } : it) }))
  const elegir = (i, cod) => {
    const cc = CARTA.find(c => c[1] === cod); const cb = COMBOS.find(c => c[0] === cod)
    setF(x => ({ ...x, items: x.items.map((it, j) => j === i ? { ...it, codigo: cod, nombre: cc ? cc[0] : cb ? cb[1].replace('ACM ', '') : cod } : it) }))
  }
  if (f && esObra(f)) {
    const c = obraCalc(f)
    const I = (k, ph, extra) => <input style={S.input} value={f[k]} placeholder={ph} onChange={e => setF({ ...f, [k]: e.target.value })} {...extra} />
    const T = (k, rows) => <textarea style={{ ...S.input, fontFamily: 'inherit' }} rows={rows} value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} />
    return (
      <div style={S.card}>
        <div style={S.cardTitle}>{f.id ? 'Editar presupuesto de obra ' + f.numero : 'Nuevo presupuesto de obra'}</div>
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Cliente</div>{I('cliente', 'Nombre o empresa')}</div>
          <div><div style={S.metricLabel}>Teléfono</div>{I('telefono', '11 5555 5555', { inputMode: 'tel' })}</div>
          <div><div style={S.metricLabel}>E-mail</div>{I('email', 'opcional')}</div>
          <div><div style={S.metricLabel}>Obra (ej: Cartel, Fachada)</div>{I('obra', 'Nombre de la obra')}</div>
          <div><div style={S.metricLabel}>Fecha</div><input style={S.input} type="date" value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></div>
          <div><div style={S.metricLabel}>Validez (días)</div>{I('validez', '7', { type: 'number' })}</div>
        </div>
        <div style={{ marginBottom: 12 }}><div style={S.metricLabel}>Descripción del trabajo (una línea por renglón)</div>{T('descripcion', 3)}</div>
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Dólar BNA</div>{I('dolar', '', { type: 'number' })}</div>
          <div><div style={S.metricLabel}>Placas a proveer</div>{I('placas', '0', { type: 'number', inputMode: 'numeric' })}</div>
          <div><div style={S.metricLabel}>USD/m² del material</div>{I('usd', '0', { type: 'number', inputMode: 'decimal' })}</div>
          <div><div style={S.metricLabel}>m² de mano de obra</div>{I('m2', '0', { type: 'number', inputMode: 'decimal' })}</div>
          <div><div style={S.metricLabel}>Mano de obra $/m²</div>{I('moM2', '0', { type: 'number', inputMode: 'numeric' })}</div>
          <div><div style={S.metricLabel}>o Total fijo s/IVA ($)</div>{I('totalFijo', 'pisa el cálculo', { type: 'number', inputMode: 'numeric' })}</div>
        </div>
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Plazo de ejecución</div>{I('plazo', 'ej: 5 días de taller + 3 de obra')}</div>
          <div><div style={S.metricLabel}>Ubicación de la obra</div>{I('ubicacion', 'Dirección, barrio')}</div>
        </div>
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Forma de pago (una por renglón)</div>{T('pago', 3)}</div>
          <div><div style={S.metricLabel}>Notas (una por renglón)</div>{T('notas', 3)}</div>
        </div>
        <div style={{ marginBottom: 12 }}><div style={S.metricLabel}>Tramitación municipal</div>{I('tramitacion', '')}</div>
        <div style={{ marginBottom: 12 }}>
          <div style={S.metricLabel}>Planos / fotos del cliente (van en la última hoja, hasta 8)</div>
          <input type="file" accept="image/*" multiple onChange={async e => {
            const fs = Array.from(e.target.files || []); e.target.value = ''
            const actuales = f._imgs || []; const nuevos = []
            for (const fl of fs.slice(0, Math.max(0, 8 - actuales.length))) { try { nuevos.push(await achicarImg(fl, 1100, 0.6)) } catch {} }
            setF(x => ({ ...x, _imgs: [...(x._imgs || []), ...nuevos] }))
          }} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {(f._imgs || []).map((im, k) => <div key={k} style={{ position: 'relative' }}><img src={im} alt="" style={{ height: 70, borderRadius: 6, border: '1px solid #ddd' }} /><button style={{ ...S.btnDanger, position: 'absolute', top: 2, right: 2, padding: '0 6px' }} onClick={() => setF(x => ({ ...x, _imgs: x._imgs.filter((_, j) => j !== k) }))}>×</button></div>)}
          </div>
        </div>
        <div style={S.metrics}>
          {c.discriminado && <div style={S.metric}><div style={S.metricLabel}>Material</div><div style={S.metricVal}>{fmt(c.material)}</div></div>}
          {c.discriminado && <div style={S.metric}><div style={S.metricLabel}>Mano de obra</div><div style={S.metricVal}>{fmt(c.manoObra)}</div></div>}
          <div style={S.metric}><div style={S.metricLabel}>Total s/IVA</div><div style={S.metricVal}>{fmt(c.neto)}</div></div>
          <div style={{ ...S.metric, background: '#E6F1FB' }}><div style={S.metricLabel}>Total c/IVA</div><div style={S.metricVal}>{fmt(c.total)}</div></div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={S.btnPrimary} disabled={busy} onClick={() => guardar(f.estado)}>Guardar</button>
          <button style={S.btn} onClick={async () => { const blob = await pdfObra(f, f._imgs); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'Presupuesto ' + (f.numero || 'borrador') + '.pdf'; a.click() }}>Ver PDF</button>
          <button style={S.btn} onClick={() => setF(null)}>Cancelar</button>
        </div>
      </div>
    )
  }
  if (f) {
    const c = pptoCalc(f)
    return (
      <div style={S.card}>
        <div style={S.cardTitle}>{f.id ? 'Editar presupuesto ' + f.numero : 'Nuevo presupuesto de placas'}</div>
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Cliente</div><input style={S.input} value={f.cliente} onChange={e => setF({ ...f, cliente: e.target.value })} placeholder="Nombre o empresa" /></div>
          <div><div style={S.metricLabel}>Teléfono (opcional)</div><input style={S.input} value={f.telefono} onChange={e => setF({ ...f, telefono: e.target.value })} placeholder="11 5555 5555" inputMode="tel" /></div>
          <div><div style={S.metricLabel}>Dólar BNA</div><input style={S.input} type="number" value={f.dolar} onChange={e => setF({ ...f, dolar: e.target.value })} /></div>
          <div><div style={S.metricLabel}>Fecha</div><input style={S.input} type="date" value={f.fecha} onChange={e => setF({ ...f, fecha: e.target.value })} /></div>
          <div><div style={S.metricLabel}>Validez (días)</div><input style={S.input} type="number" value={f.validez} onChange={e => setF({ ...f, validez: e.target.value })} /></div>
        </div>
        {f.items.map((it, i) => (
          <div key={i} style={{ ...S.formRow, alignItems: 'end', background: '#fafafa', border: '0.5px solid #eee', borderRadius: 8, padding: 8 }}>
            <div style={{ gridColumn: 'span 2' }}><div style={S.metricLabel}>Color / combinación</div>
              <select style={S.input} value={it.codigo} onChange={e => elegir(i, e.target.value)}>
                <optgroup label="Carta 2026">{CARTA.map(c => <option key={c[1]} value={c[1]}>{c[0]} · {c[1]}</option>)}</optgroup>
                <optgroup label="Doble faz (combinadas)">{COMBOS.map(c => <option key={c[0]} value={c[0]}>{c[1]} · {c[0]}</option>)}</optgroup>
              </select></div>
            <div><div style={S.metricLabel}>Placas</div><input style={S.input} type="number" inputMode="numeric" value={it.placas} onChange={e => setItem(i, 'placas', e.target.value)} /></div>
            <div><div style={S.metricLabel}>USD / m²</div><input style={S.input} type="number" inputMode="decimal" value={it.usd} onChange={e => setItem(i, 'usd', e.target.value)} /></div>
            <div style={{ fontSize: 12, color: '#555' }}>{fmt(c.items[i]?.importe)}<br /><button style={S.btnDanger} onClick={() => setF({ ...f, items: f.items.filter((_, j) => j !== i) })}>Quitar</button></div>
          </div>
        ))}
        <button style={S.btnSm} onClick={() => setF({ ...f, items: [...f.items, { codigo: '1008002', nombre: 'Bright Silver', placas: '', usd: f.items[f.items.length - 1]?.usd || '' }] })}>+ Agregar color</button>
        <div style={S.sep} />
        <div style={S.formRow}>
          <div><div style={S.metricLabel}>Descuento comercial %</div><input style={S.input} type="number" value={f.descPct} onChange={e => setF({ ...f, descPct: e.target.value })} placeholder="0" /></div>
          <div><div style={S.metricLabel}>Forma de pago</div><input style={S.input} value={f.pago} onChange={e => setF({ ...f, pago: e.target.value })} /></div>
          <div><div style={S.metricLabel}>Entrega</div><input style={S.input} value={f.corte ? 'Mínimo 7 días' : f.entrega} disabled={f.corte} onChange={e => setF({ ...f, entrega: e.target.value })} /></div>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, paddingTop: 16 }}><input type="checkbox" checked={!!f.corte} onChange={e => setF({ ...f, corte: e.target.checked })} /> Lleva corte y routeado</label>
        </div>
        <div style={{ marginBottom: 12 }}><div style={S.metricLabel}>Observaciones (salen en el PDF)</div><input style={S.input} value={f.obs} onChange={e => setF({ ...f, obs: e.target.value })} /></div>
        <div style={{ ...S.metrics }}>
          <div style={S.metric}><div style={S.metricLabel}>Subtotal</div><div style={S.metricVal}>{fmt(c.sub)}</div></div>
          {c.desc > 0 && <div style={S.metric}><div style={S.metricLabel}>Descuento</div><div style={{ ...S.metricVal, color: '#A32D2D' }}>-{fmt(c.desc)}</div></div>}
          <div style={S.metric}><div style={S.metricLabel}>IVA 21%</div><div style={S.metricVal}>{fmt(c.iva)}</div></div>
          <div style={{ ...S.metric, background: '#E6F1FB' }}><div style={S.metricLabel}>TOTAL</div><div style={S.metricVal}>{fmt(c.total)}</div></div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button style={S.btnPrimary} disabled={busy} onClick={() => guardar(f.estado)}>Guardar</button>
          <button style={S.btn} onClick={async () => { const blob = await pdfDe(f); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'Presupuesto ' + (f.numero || 'borrador') + '.pdf'; a.click() }}>Ver PDF</button>
          <button style={S.btn} onClick={() => setF(null)}>Cancelar</button>
        </div>
      </div>
    )
  }
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        {[['PLACAS', 'Placas (PP)'], ['OBRA', 'Obras (PO)'], ['TODOS', 'Todos']].map(([k, t]) => <button key={k} style={{ ...S.btn, fontWeight: 600, ...(vista === k ? { background: '#171D80', color: '#fff', borderColor: '#171D80' } : {}) }} onClick={() => setVista(k)}>{t}{k !== 'TODOS' ? ' · ' + cuenta(k) : ''}</button>)}
      </div>
      <div style={S.metrics}>
        <div style={S.metric}><div style={S.metricLabel}>Abiertos</div><div style={S.metricVal}>{abiertos.length}</div><div style={{ fontSize: 11, color: '#888' }}>{fmt(abiertos.reduce((s, p) => s + totalDe(p), 0))}</div></div>
        <div style={{ ...S.metric, background: llamar.length ? '#FAEEDA' : '#f5f5f5' }}><div style={S.metricLabel}>Para seguir hoy</div><div style={S.metricVal}>{llamar.length}</div><div style={{ fontSize: 11, color: '#888' }}>10+ días sin respuesta</div></div>
        <div style={S.metric}><div style={S.metricLabel}>Ganados</div><div style={{ ...S.metricVal, color: '#3B6D11' }}>{ganados.length}</div><div style={{ fontSize: 11, color: '#888' }}>{fmt(ganados.reduce((s, p) => s + totalDe(p), 0))}</div></div>
        <div style={S.metric}><div style={S.metricLabel}>Ticket ganado prom.</div><div style={S.metricVal}>{ganados.length ? fmt(ganados.reduce((s, p) => s + totalDe(p), 0) / ganados.length) : '-'}</div></div>
        <div style={S.metric}><div style={S.metricLabel}>Tasa de cierre</div><div style={S.metricVal}>{tasa === null ? '-' : tasa + '%'}</div></div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, alignItems: 'center' }}>
        {!SOLO_LECTURA && <button style={S.btnPrimary} onClick={() => setF(PPTO_VACIO())}>+ Presupuesto de placas</button>}
        {!SOLO_LECTURA && <button style={S.btnPrimary} onClick={() => setF(OBRA_VACIA())}>+ Presupuesto de obra</button>}
        {['ABIERTOS', 'GANADO', 'PERDIDO', 'TODOS'].map(x => <button key={x} style={{ ...S.btnSm, ...(filtro === x ? { background: '#171D80', color: '#fff', borderColor: '#171D80' } : {}) }} onClick={() => setFiltro(x)}>{x === 'ABIERTOS' ? 'Abiertos' : x === 'GANADO' ? 'Ganados' : x === 'PERDIDO' ? 'Perdidos' : 'Todos'}</button>)}
      </div>
      {remV && <RemitoModal v={remV} ventas={todasV} onClose={() => setRemV(null)} onSave={(vv, r) => apiPut('/api/ventas', vv.id, { remito: r }, '/api/ventas')} />}
      {pv && (
        <div style={{ ...S.card, border: '1px solid #171D80' }}>
          <div style={S.cardTitle}>Pasar a venta · Presupuesto {pv.p.numero} · {fmt(presTotal(pv.p))} c/IVA</div>
          <div style={S.formRow}>
            <div><div style={S.metricLabel}>N.º de factura</div><input style={S.input} value={pv.fac} onChange={e => setPv({ ...pv, fac: e.target.value })} placeholder="ej: 1394 (SB-… si no lleva factura)" /></div>
            <div><div style={S.metricLabel}>Facturado a (razón social)</div><input style={S.input} value={pv.facA} onChange={e => setPv({ ...pv, facA: e.target.value })} /></div>
            <div><div style={S.metricLabel}>Fecha de la factura</div><input style={S.input} type="date" value={pv.fecha} onChange={e => setPv({ ...pv, fecha: e.target.value })} /></div>
            {esObra(pv.p) && <div><div style={S.metricLabel}>Quién la hace</div><select style={S.input} value={pv.modal} onChange={e => setPv({ ...pv, modal: e.target.value })}><option>OBRA ALEJANDRO</option><option>OBRA AGUSTIN</option></select></div>}
          </div>
          <div style={{ fontSize: 12, color: '#666', marginBottom: 10 }}>Se crea la venta pendiente de cobro y entrega, con el costo de las placas calculado (USD 20/m² × dólar del presupuesto).</div>
          <div style={{ display: 'flex', gap: 8 }}><button style={S.btnPrimary} disabled={busy} onClick={confirmarPv}>Crear venta</button><button style={S.btn} onClick={() => setPv(null)}>Cancelar</button></div>
        </div>
      )}
      {!vis.length && <div style={S.empty}>No hay presupuestos acá todavía.</div>}
      {vis.map(p => {
        const dias = seg(p), est = p.estado || 'BORRADOR', [bg, fg] = ESTADO_PPTO[est] || ESTADO_PPTO.BORRADOR
        const urg = est === 'ENVIADO' && dias >= 10
        return (
          <div key={p.id} style={{ ...S.card, borderLeft: urg ? '4px solid ' + (dias >= 20 ? '#E24B4A' : '#EF9F27') : undefined }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
              <div><b>{p.cliente}</b> <span style={{ color: '#888', fontSize: 12 }}>· {p.numero} · {fmtF(p.fecha)}</span>
                <div style={{ fontSize: 12, color: '#666', marginTop: 2 }}>{esObra(p) ? 'OBRA · ' + (p.obra || p.ubicacion || '') + (parseFloat(p.m2) ? ' · ' + p.m2 + ' m²' : '') : (p.items || []).map(i => i.placas + ' ' + i.nombre).join(' + ')}{p.telefono ? ' · ' + p.telefono : ''}</div></div>
              <div style={{ textAlign: 'right' }}><b>{fmt(totalDe(p))}</b> <span style={{ fontSize: 11, color: '#888' }}>c/IVA</span>
                <div><span style={{ background: bg, color: fg, padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 500 }}>{est}</span>{est === 'ENVIADO' && <span style={{ fontSize: 11, color: urg ? '#A32D2D' : '#888', marginLeft: 6 }}>{dias === 0 ? 'hoy' : 'hace ' + dias + ' d'}{urg ? ' · hacer seguimiento' : ''}</span>}</div></div>
            </div>
            {p.fac && (() => {
              const v = vtas.find(x => String(x.fac) === String(p.fac))
              if (!v) return <div style={{ fontSize: 12, color: '#27500A', marginTop: 4 }}>🧾 Facturado: fac {p.fac}{p.facturadoA && p.facturadoA !== p.cliente ? ' a ' + p.facturadoA : ''}</div>
              const c = civaDe(v), cob = cobPara(v.fac, cobs), saldo = c - cob
              return (
                <div style={{ fontSize: 12, marginTop: 6, padding: '8px 10px', background: '#F1F6EC', borderRadius: 8, lineHeight: 1.6 }}>
                  <div style={{ fontWeight: 600, color: '#27500A' }}>🧾 Factura {v.fac} · {fmtF(v.fecha)}{p.facturadoA && p.facturadoA !== p.cliente ? ' · a ' + p.facturadoA : ''}</div>
                  <div>Total c/IVA <b>{fmt(c)}</b> · Cobrado {fmt(cob)} · Saldo <b style={{ color: Math.abs(saldo) < 1 ? '#3B6D11' : '#A32D2D' }}>{Math.abs(saldo) < 1 ? 'al día ✓' : fmt(saldo)}</b></div>
                  <div>Entrega: {v.entrega ? '✓ retirada el ' + fmtF(v.entrega) : 'pendiente de retiro'}</div>
                </div>
              )
            })()}
            {p.motivo && est === 'PERDIDO' && <div style={{ fontSize: 12, color: '#791F1F', marginTop: 4 }}>Motivo: {p.motivo}</div>}
            {!SOLO_LECTURA && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
              <button style={S.btnSm} onClick={() => compartir(p)}>📄 PDF / Compartir</button>
              {(p.telefono || est === 'ENVIADO') && <button style={S.btnSm} onClick={() => whatsapp(p)}>💬 {est === 'ENVIADO' ? 'Seguimiento WhatsApp' : 'WhatsApp'}</button>}
              {(est === 'ENVIADO' || est === 'BORRADOR') && <button style={S.btnSm} onClick={() => put(p.id, { estado: 'GANADO', fechaCierre: hoy() })}>✅ Ganado</button>}
              {(est === 'ENVIADO' || est === 'BORRADOR') && <button style={S.btnSm} onClick={() => { const m = prompt('¿Por qué se perdió? (precio, plazo, eligió otro…)') ; if (m !== null) put(p.id, { estado: 'PERDIDO', fechaCierre: hoy(), motivo: m }) }}>❌ Perdido</button>}
              {p.fac && <FacturaPdfBtn fac={p.fac} />}
              {p.fac && <button style={S.btnSm} onClick={async () => { const vs = await fetch('/api/ventas').then(r => r.json()); const v = vs.find(x => String(x.fac) === String(p.fac)); if (v && (v.lineas || []).length) { setTodasV(vs); setRemV(v); window.scrollTo(0, 0) } else alert('La venta ' + p.fac + ' no tiene placas cargadas.') }}>📄 Remito</button>}
              {est === 'GANADO' && !p.fac && <button style={{ ...S.btnSm, background: '#171D80', color: '#fff', borderColor: '#171D80' }} onClick={() => abrirPv(p)}>🧾 Pasar a venta</button>}
              {(est === 'GANADO' || est === 'PERDIDO') && <button style={S.btnSm} onClick={() => put(p.id, { estado: 'ENVIADO', fechaCierre: '', motivo: '' })}>↩ Reabrir</button>}
              <button style={S.btnSm} onClick={async () => setF(esObra(p) ? { ...p, _imgs: await imgsDe(p) } : { ...p })}>✏️ Editar</button>
              <button style={S.btnSm} onClick={async () => setF({ ...p, ...(esObra(p) ? { _imgs: await imgsDe(p) } : {}), id: undefined, numero: undefined, estado: 'BORRADOR', fecha: hoy(), fechaEnvio: '', fechaCierre: '', motivo: '' })}>⧉ Duplicar</button>
              <button style={S.btnDanger} onClick={async () => { if (confirm('¿Borrar este presupuesto?')) { await fetch('/api/presupuestos?id=' + p.id, { method: 'DELETE' }); cargar() } }}>Borrar</button>
            </div>}
          </div>
        )
      })}
    </div>
  )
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
