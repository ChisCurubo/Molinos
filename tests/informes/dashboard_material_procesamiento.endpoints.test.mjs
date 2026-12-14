import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Test de los DASHBOARDS de Material y de Procesamiento (/informes/dashboard/*). Solo lectura, no crea datos.
 * Se verifican invariantes: las partes suman el total, los meses vienen completos y sin huecos, validaciones y auth.
 *
 * Requisitos: server en :3005.   Uso: node tests/informes/dashboard_material_procesamiento.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;

const near = (a, b, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
function check(name, cond, detail = '') {
    results.push({ name, ok: !!cond });
    console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`);
    return !!cond;
}
let COOKIE = '';
async function req(method, p, body, conAuth = true) {
    const r = await fetch(BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(conAuth && COOKIE ? { Cookie: COOKIE } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    let j; try { j = await r.json(); } catch { j = null; }
    const t = (r.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('token='));
    if (t) COOKIE = t;
    return { status: r.status, j };
}
const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const esNumero = v => typeof v === 'number' && Number.isFinite(v);

async function main() {
    console.log('\n===== AUTENTICACIÓN =====');
    let r = await req('GET', '/informes/dashboard/material', undefined, false);
    check('sin sesión → 401', r.status === 401, `status=${r.status}`);
    r = await req('POST', '/auth/login', { username: USER, password: PASS });
    check('login', r.status === 200 && !!COOKIE, `status=${r.status}`);

    console.log('\n===== VALIDACIONES =====');
    for (const d of ['material', 'procesamiento']) {
        r = await req('GET', `/informes/dashboard/${d}?desde=2026-13-01`);
        check(`${d}: fecha inválida → 400`, r.status === 400, `status=${r.status}`);
        r = await req('GET', `/informes/dashboard/${d}?desde=2026-06-01&hasta=2026-01-01`);
        check(`${d}: desde > hasta → 400`, r.status === 400, `status=${r.status}`);
        r = await req('GET', `/informes/dashboard/${d}?desde=2010-01-01&hasta=2026-01-01`);
        check(`${d}: rango > 5 años → 400`, r.status === 400, `status=${r.status}`);
    }

    console.log('\n===== DASHBOARD MATERIAL (rango amplio 2025-2026) =====');
    r = await req('GET', '/informes/dashboard/material?desde=2025-01-01&hasta=2026-12-31');
    check('200 y success', r.status === 200 && r.j?.success === true, `status=${r.status}`);
    const m = r.j?.data;
    if (!m) throw new Error('Sin datos de material');
    check('rango devuelto igual al pedido', m.rango.desde === '2025-01-01' && m.rango.hasta === '2026-12-31');
    check('kpis numéricos (no texto)', ['entradas', 'ton_secas', 'ton_humedas', 'gramos_au', 'valor_material'].every(k => esNumero(m.kpis[k])));
    check('hay entradas en la BD real', m.kpis.entradas > 0, `entradas=${m.kpis.entradas}`);
    const meses = m.series.entradas_por_mes;
    check('24 meses completos (sin huecos)', meses.length === 24 && meses[0].mes === '2025-01' && meses[23].mes === '2026-12', `n=${meses.length}`);
    check('Σ entradas por mes = KPI', sum(meses, x => x.entradas) === m.kpis.entradas);
    check('Σ ton secas por mes = KPI', near(sum(meses, x => x.ton_secas), m.kpis.ton_secas, 0.05));
    check('Σ valor por mes = KPI', near(sum(meses, x => x.valor_material), m.kpis.valor_material, 1));
    const d = m.distribuciones;
    check('Σ por tipo de material = KPI toneladas', near(sum(d.por_tipo_material, x => x.ton_secas), m.kpis.ton_secas, 0.05));
    check('Σ por zona = KPI toneladas', near(sum(d.por_zona, x => x.ton_secas), m.kpis.ton_secas, 0.05));
    check('Σ distribución de tenor = nº de entradas', sum(d.por_tenor, x => x.entradas) === m.kpis.entradas);
    check('Σ entradas por estado = nº de entradas', sum(d.entradas_por_estado, x => x.entradas) === m.kpis.entradas);
    check('top minas ordenado por toneladas desc', m.rankings.top_minas.every((x, i, a) => i === 0 || a[i - 1].ton_secas >= x.ton_secas));
    check('top minas ≤ 10 y top mineros ≤ 10', m.rankings.top_minas.length <= 10 && m.rankings.top_mineros.length <= 10);
    check('Σ top minas ≤ total', sum(m.rankings.top_minas, x => x.ton_secas) <= m.kpis.ton_secas + 0.05);
    check('tenor ponderado dentro de rango razonable o null', m.kpis.tenor_ponderado === null || (m.kpis.tenor_ponderado >= 0 && m.kpis.tenor_ponderado < 1000), `tenor=${m.kpis.tenor_ponderado}`);
    const vm = m.series.viajes_por_mes;
    check('Σ viajes por mes = KPI viajes', sum(vm, x => x.viajes) === m.kpis.viajes, `viajes=${m.kpis.viajes}`);
    check('Σ viajes por estado = KPI viajes', sum(d.viajes_por_estado, x => x.viajes) === m.kpis.viajes);
    check('últimos viajes ≤ 8', m.ultimos_viajes.length <= 8);
    check('alertas es un arreglo con nivel/código/mensaje', Array.isArray(m.alertas) && m.alertas.every(a => a.nivel && a.codigo && a.mensaje));
    check('stock húmedo y seco numéricos', esNumero(m.kpis.stock_humedo_ton) && esNumero(m.kpis.stock_seco_ton), `h=${m.kpis.stock_humedo_ton} s=${m.kpis.stock_seco_ton}`);

    console.log('\n===== MATERIAL: PAGADO VS SIN PAGAR =====');
    for (const c of ['material', 'flete', 'agua']) {
        const b = m.pagos[c];
        check(`${c}: valor = pagado + saldo`, near(b.valor, b.pagado + b.saldo, 0.05), `valor=${b.valor} pagado=${b.pagado} saldo=${b.saldo}`);
        check(`${c}: Σ por estado = total`, near(sum(b.por_estado, x => x.valor), b.valor, 0.05) && sum(b.por_estado, x => x.registros) === b.registros);
        check(`${c}: Σ por mes = total (24 meses)`, b.por_mes.length === 24 && near(sum(b.por_mes, x => x.valor), b.valor, 0.05) && near(sum(b.por_mes, x => x.pagado), b.pagado, 0.05));
        check(`${c}: pct_pagado coherente`, b.valor > 0 ? near(b.pct_pagado, (b.pagado / b.valor) * 100, 0.1) : b.pct_pagado === null, `pct=${b.pct_pagado}`);
        check(`${c}: mayores saldos ordenados desc y > 0`, b.mayores_saldos.every((x, i, a) => x.saldo > 0 && (i === 0 || a[i - 1].saldo >= x.saldo)));
    }
    check('entradas sin cuenta por pagar es número ≤ entradas', esNumero(m.pagos.entradas_sin_cuenta_por_pagar) && m.pagos.entradas_sin_cuenta_por_pagar <= m.kpis.entradas, `n=${m.pagos.entradas_sin_cuenta_por_pagar}`);
    check('registros de pago de material = entradas del rango (no canceladas)', m.pagos.material.registros === m.kpis.entradas, `${m.pagos.material.registros} vs ${m.kpis.entradas}`);
    check('valor de pago de material ≈ KPI valor_material', near(m.pagos.material.valor, m.kpis.valor_material, 1), `${m.pagos.material.valor} vs ${m.kpis.valor_material}`);

    console.log('\n===== MATERIAL: EMBUDO material → lote → viaje =====');
    const cr = m.embudo.crudo;
    check('procesado + sin procesar = recibido', near(cr.procesado_ton_seco + cr.sin_procesar_ton_seco, cr.recibido_ton_seco, 0.01), `${cr.procesado_ton_seco}+${cr.sin_procesar_ton_seco} vs ${cr.recibido_ton_seco}`);
    check('recibido del embudo = KPI toneladas secas + lo aún sin valorar (estimado)', near(cr.recibido_ton_seco, m.kpis.ton_secas + cr.sin_valorar_ton_seco_estimado, 0.01), `${cr.recibido_ton_seco} vs ${m.kpis.ton_secas}+${cr.sin_valorar_ton_seco_estimado}`);
    check('entradas sin valorar coinciden entre KPI y embudo', m.kpis.entradas_sin_valorar === cr.entradas_sin_valorar, `${m.kpis.entradas_sin_valorar} vs ${cr.entradas_sin_valorar}`);
    check('% procesado + % sin procesar ≈ 100', cr.recibido_ton_seco > 0 ? near(cr.pct_procesado + cr.pct_sin_procesar, 100, 0.2) : cr.pct_procesado === null, `${cr.pct_procesado}+${cr.pct_sin_procesar}`);
    check('entradas sin lote ≤ entradas', cr.entradas_sin_lote <= cr.entradas);
    check('antigüedad: Σ ton = sin procesar histórico (≥ el del rango)', sum(m.embudo.antiguedad_sin_procesar, x => x.ton_secas) >= cr.sin_procesar_ton_seco - 0.01);
    const co = m.embudo.concentrado;
    check('destinos del concentrado ≥ 0', [co.despachado_ton_seco, co.en_viaje_armado_ton_seco, co.sin_viaje_ton_seco].every(v => v >= 0));
    check('producido − destinos = diferencia', near(co.producido_ton_seco - co.despachado_ton_seco - co.en_viaje_armado_ton_seco - co.sin_viaje_ton_seco, co.diferencia_ton_seco, 0.01), `dif=${co.diferencia_ton_seco}`);
    check('porcentajes del concentrado dentro de 0–100', [co.pct_despachado, co.pct_en_viaje_armado, co.pct_sin_viaje].every(v => v === null || (v >= 0 && v <= 100)));

    console.log('\n===== MATERIAL: rango vacío (futuro) y rango por defecto =====');
    r = await req('GET', '/informes/dashboard/material?desde=2090-01-01&hasta=2090-03-31');
    check('rango sin datos → 200 con ceros', r.status === 200 && r.j.data.kpis.entradas === 0 && r.j.data.kpis.tenor_ponderado === null);
    check('rango sin datos → pagos y embudo en cero/null', r.j.data.pagos.material.valor === 0 && r.j.data.pagos.material.pct_pagado === null && r.j.data.embudo.crudo.pct_sin_procesar === null && r.j.data.embudo.concentrado.pct_sin_viaje === null);
    check('rango sin datos → 3 meses en cero',r.j.data.series.entradas_por_mes.length === 3 && r.j.data.series.entradas_por_mes.every(x => x.entradas === 0));
    r = await req('GET', '/informes/dashboard/material');
    check('sin fechas → últimos 6 meses', r.status === 200 && r.j.data.series.entradas_por_mes.length === 6, `n=${r.j?.data?.series?.entradas_por_mes?.length}`);

    console.log('\n===== DASHBOARD PROCESAMIENTO (rango amplio) =====');
    r = await req('GET', '/informes/dashboard/procesamiento?desde=2025-01-01&hasta=2026-12-31');
    check('200 y success', r.status === 200 && r.j?.success === true, `status=${r.status}`);
    const p = r.j?.data;
    if (!p) throw new Error('Sin datos de procesamiento');
    check('kpis numéricos', ['lotes', 'ton_procesadas', 'ton_concentrado_seco', 'maquila_total', 'merma_au_g', 'analisis'].every(k => esNumero(p.kpis[k])));
    check('hay lotes en la BD real', p.kpis.lotes > 0, `lotes=${p.kpis.lotes}`);
    const lm = p.series.lotes_por_mes;
    check('24 meses completos', lm.length === 24 && lm[0].mes === '2025-01', `n=${lm.length}`);
    check('Σ lotes por mes = KPI', sum(lm, x => x.lotes) === p.kpis.lotes);
    check('Σ ton procesadas por mes = KPI', near(sum(lm, x => x.ton_procesadas), p.kpis.ton_procesadas, 0.05));
    check('Σ maquila por mes = KPI', near(sum(lm, x => x.maquila_total), p.kpis.maquila_total, 1));
    check('Σ análisis por tipo = KPI análisis', sum(p.distribuciones.analisis_por_tipo, x => x.analisis) === p.kpis.analisis);
    check('Σ análisis por mes = KPI análisis', sum(p.series.analisis_por_mes, x => x.analisis) === p.kpis.analisis);
    check('Σ análisis por laboratorio = KPI análisis', sum(p.distribuciones.analisis_por_laboratorio, x => x.analisis) === p.kpis.analisis);
    check('procesos usados ≤ lotes', Object.values(p.distribuciones.procesos_usados).every(v => v <= p.kpis.lotes));
    check('lotes recientes ≤ 10 y con flags booleanos', p.lotes_recientes.length <= 10 && p.lotes_recientes.every(l => typeof l.hizo_molienda === 'boolean'));
    check('relación de concentración > 0 o null', p.kpis.relacion_concentracion === null || p.kpis.relacion_concentracion > 0, `rel=${p.kpis.relacion_concentracion}`);
    check('alertas bien formadas', p.alertas.every(a => a.nivel && a.codigo && a.mensaje));
    const dc = p.distribuciones.destino_concentrado;
    check('destino del concentrado = el del dashboard de material (misma fuente)', JSON.stringify(dc) === JSON.stringify(m.embudo.concentrado));
    check('producido del destino = KPI concentrado seco', near(dc.producido_ton_seco, p.kpis.ton_concentrado_seco, 0.01));

    const fallos = results.filter(x => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach(f => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
