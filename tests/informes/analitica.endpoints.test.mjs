import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Test de la ANALÍTICA de planta (/informes): trazabilidad de lote, cumplimiento de viajes, calidad, rentabilidad,
 * ciclo y laboratorio. Solo lectura, no crea datos. Se verifican invariantes (sumas, rangos, coherencia entre endpoints).
 *
 * Requisitos: server en :3005.   Uso: node tests/informes/analitica.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;
const RANGO = '?desde=2025-01-01&hasta=2026-12-31';

const near = (a, b, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
function check(name, cond, detail = '') { results.push({ name, ok: !!cond }); console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); return !!cond; }
let COOKIE = '';
async function req(method, p, body, conAuth = true) {
    const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(conAuth && COOKIE ? { Cookie: COOKIE } : {}) }, body: body ? JSON.stringify(body) : undefined });
    let j; try { j = await r.json(); } catch { j = null; }
    const t = (r.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('token='));
    if (t) COOKIE = t;
    return { status: r.status, j };
}
const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const esNum = v => typeof v === 'number' && Number.isFinite(v);
const alertasOk = a => Array.isArray(a) && a.every(x => x.nivel && x.codigo && x.mensaje);

async function main() {
    console.log('\n===== AUTENTICACIÓN Y VALIDACIÓN =====');
    const rutas = ['dashboard/viajes', 'dashboard/calidad', 'dashboard/rentabilidad', 'dashboard/ciclo', 'dashboard/laboratorio', 'trazabilidad/lote/1'];
    for (const ru of rutas) { const r = await req('GET', `/informes/${ru}`, undefined, false); check(`${ru}: sin sesión → 401`, r.status === 401, `status=${r.status}`); }
    let r = await req('POST', '/auth/login', { username: USER, password: PASS });
    check('login', r.status === 200 && !!COOKIE);
    for (const ru of rutas.slice(0, 5)) {
        r = await req('GET', `/informes/${ru}?desde=2026-13-01`); check(`${ru}: fecha inválida → 400`, r.status === 400);
        r = await req('GET', `/informes/${ru}?desde=2026-06-01&hasta=2026-01-01`); check(`${ru}: desde > hasta → 400`, r.status === 400);
    }
    r = await req('GET', '/informes/trazabilidad/lote/abc'); check('trazabilidad: id no numérico → 400', r.status === 400);
    r = await req('GET', '/informes/trazabilidad/lote/99999999'); check('trazabilidad: lote inexistente → 404', r.status === 404, `status=${r.status}`);

    console.log('\n===== CALIDAD =====');
    r = await req('GET', `/informes/dashboard/calidad${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true);
    const cal = r.j.data;
    check('kpis numéricos', ['entradas', 'entradas_con_tenor'].every(k => esNum(cal.kpis[k])) && esNum(cal.kpis.tenor_ponderado));
    check('entradas con tenor ≤ entradas', cal.kpis.entradas_con_tenor <= cal.kpis.entradas);
    check('tenor entre mínimo y máximo', cal.kpis.tenor_ponderado >= cal.kpis.tenor_min && cal.kpis.tenor_ponderado <= cal.kpis.tenor_max);
    check('por mina ≤ 20, ordenado por toneladas desc', cal.por_mina.length <= 20 && cal.por_mina.every((x, i, a) => i === 0 || a[i - 1].ton_secas >= x.ton_secas));
    check('consistencia con valores válidos', cal.por_mina.every(x => ['estable', 'moderada', 'volatil', 'pocos_datos'].includes(x.consistencia)));
    check('pocos_datos ⇔ menos de 5 entradas con tenor', cal.por_mina.every(x => (x.consistencia === 'pocos_datos') === (x.entradas_con_tenor < 5 || x.cv === null)));
    check('tenor de cada mina entre su mínimo y máximo', cal.por_mina.every(x => x.tenor_ponderado === null || (x.tenor_ponderado >= x.tenor_min - 1e-6 && x.tenor_ponderado <= x.tenor_max + 1e-6)));
    check('por minero ≤ 10', cal.por_minero.length <= 10);
    check('tendencia: ≤ 5 minas y un punto por mes (24)', cal.tendencia_tenor.series.length <= 5 && cal.tendencia_tenor.meses.length === 24 && cal.tendencia_tenor.series.every(s => s.tenor_ponderado.length === 24));
    check('humedad: Σ entradas = entradas', sum(cal.distribucion_humedad, x => x.entradas) === cal.kpis.entradas);
    check('alertas bien formadas', alertasOk(cal.alertas));

    console.log('\n===== RENTABILIDAD =====');
    r = await req('GET', `/informes/dashboard/rentabilidad${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true);
    const ren = r.j.data;
    check('costo directo = suma de sus componentes', near(ren.kpis.costo_directo, ren.kpis.material + ren.kpis.flete + ren.kpis.cargue + ren.kpis.bascula + ren.kpis.maquila + ren.kpis.adicional, 0.05));
    check('desglose de costos suma el costo directo', near(sum(ren.desglose_costos, x => x.valor), ren.kpis.costo_directo, 0.05));
    check('costo por gramo = costo / gramos', near(ren.kpis.costo_por_gramo, ren.kpis.costo_directo / ren.kpis.gramos_au, 0.01));
    check('serie mensual: 24 meses y Σ costo = KPI', ren.series.por_mes.length === 24 && near(sum(ren.series.por_mes, x => x.costo_directo), ren.kpis.costo_directo, 1));
    check('serie mensual: Σ excedente = KPI', near(sum(ren.series.por_mes, x => x.excedente), ren.kpis.excedente, 1));
    check('por mina ≤ 15 ordenado por excedente desc', ren.por_mina.length <= 15 && ren.por_mina.every((x, i, a) => i === 0 || a[i - 1].excedente >= x.excedente));
    check('Σ costo por mina ≤ total', sum(ren.por_mina, x => x.costo_directo) <= ren.kpis.costo_directo + 1);
    check('entradas valoradas + excluidas = entradas del rango', ren.kpis.entradas + ren.kpis.entradas_sin_valorar_excluidas === cal.kpis.entradas, `${ren.kpis.entradas}+${ren.kpis.entradas_sin_valorar_excluidas} vs ${cal.kpis.entradas}`);
    check('alertas bien formadas', alertasOk(ren.alertas));

    console.log('\n===== CICLO =====');
    r = await req('GET', `/informes/dashboard/ciclo${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true);
    const ci = r.j.data;
    const proc = await req('GET', `/informes/dashboard/procesamiento${RANGO}`);
    check('lotes del ciclo = lotes del dashboard de procesamiento', ci.kpis.lotes === proc.j.data.kpis.lotes, `${ci.kpis.lotes} vs ${proc.j.data.kpis.lotes}`);
    check('promedios no negativos o null', [ci.kpis.dias_acopio_promedio, ci.kpis.dias_proceso_promedio, ci.kpis.dias_a_viaje_promedio].every(v => v === null || v >= 0));
    check('serie mensual completa (24 meses) y Σ lotes = lotes', ci.series.por_mes.length === 24 && sum(ci.series.por_mes, x => x.lotes) === ci.kpis.lotes);
    check('distribución de duración: Σ ≤ lotes', sum(ci.distribucion_duracion_proceso, x => x.lotes) <= ci.kpis.lotes);
    check('lotes más lentos ≤ 10 ordenados por total desc', ci.lotes_mas_lentos.length <= 10 && ci.lotes_mas_lentos.every((x, i, a) => i === 0 || a[i - 1].dias_total >= x.dias_total));
    check('lotes abiertos ordenados por días desc', ci.lotes_abiertos_mas_viejos.every((x, i, a) => i === 0 || a[i - 1].dias_abierto >= x.dias_abierto));
    check('lotes abiertos del KPI ≥ lista', ci.kpis.lotes_abiertos >= ci.lotes_abiertos_mas_viejos.length);
    check('alertas bien formadas', alertasOk(ci.alertas));

    console.log('\n===== LABORATORIO =====');
    r = await req('GET', `/informes/dashboard/laboratorio${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true);
    const lab = r.j.data;
    check('entradas con + sin cabeza = entradas', lab.kpis.entradas_con_cabeza + lab.kpis.entradas_sin_cabeza === lab.kpis.entradas);
    check('entradas del laboratorio = entradas de calidad', lab.kpis.entradas === cal.kpis.entradas);
    check('cobertura % coherente', near(lab.kpis.pct_cobertura_cabeza, (lab.kpis.entradas_con_cabeza / lab.kpis.entradas) * 100, 0.1));
    check('lotes con + sin análisis = lotes cerrados', lab.kpis.lotes_con_concentrado + lab.kpis.lotes_sin_concentrado === lab.kpis.lotes_cerrados);
    const b = lab.brecha_tenor;
    check('brecha = analizado − pagado', near(b.brecha_gr_t, b.tenor_analizado - b.tenor_pagado, 0.001), `${b.brecha_gr_t}`);
    check('menos + más + iguales = entradas comparadas', b.entradas_pagadas_con_menos + b.entradas_pagadas_con_mas + b.entradas_iguales === b.entradas_comparadas);
    check('sin atípicos: entradas + atípicas = comparadas', b.sin_atipicos.entradas + b.sin_atipicos.entradas_atipicas === b.entradas_comparadas);
    check('sin atípicos: analizado ≤ analizado con atípicos', b.sin_atipicos.tenor_analizado === null || b.sin_atipicos.tenor_analizado <= b.tenor_analizado + 1e-6);
    check('entradas comparadas ≤ entradas con tenor (calidad)', b.entradas_comparadas <= cal.kpis.entradas_con_tenor);
    check('serie mensual: 24 meses y Σ entradas = comparadas', lab.series.brecha_por_mes.length === 24 && sum(lab.series.brecha_por_mes, x => x.entradas) === b.entradas_comparadas);
    check('serie mensual: Σ gramos diferencia = KPI', near(sum(lab.series.brecha_por_mes, x => x.gramos_diferencia), b.gramos_diferencia, 0.1));
    check('mayores brechas ≤ 10 ordenadas por |brecha| desc', lab.mayores_brechas.length <= 10 && lab.mayores_brechas.every((x, i, a) => i === 0 || Math.abs(a[i - 1].brecha) >= Math.abs(x.brecha) - 1e-9));
    check('brecha por mina ≤ 10', lab.brecha_por_mina.length <= 10);
    check('alertas bien formadas', alertasOk(lab.alertas));

    console.log('\n===== CUMPLIMIENTO DE VIAJES =====');
    r = await req('GET', `/informes/dashboard/viajes${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true, `status=${r.status}`);
    const vj = r.j.data;
    const mat = await req('GET', `/informes/dashboard/material${RANGO}`);
    check('nº de viajes = el del dashboard de material', vj.kpis.viajes === mat.j.data.kpis.viajes, `${vj.kpis.viajes} vs ${mat.j.data.kpis.viajes}`);
    check('un registro por viaje', vj.viajes.length === vj.kpis.viajes);
    check('Σ gramos comprados por viaje = KPI', near(sum(vj.viajes, x => x.gramos_au_comprados), vj.kpis.gramos_au_comprados, 0.1));
    check('Σ gramos vendidos por viaje = KPI', near(sum(vj.viajes, x => x.gramos_au_vendidos), vj.kpis.gramos_au_vendidos, 0.1));
    check('recuperación + merma = 100 %', near(vj.kpis.pct_recuperacion_au + vj.kpis.pct_merma_au, 100, 0.01));
    check('semáforo con valores válidos y resumen suma los viajes', vj.viajes.every(x => ['ok', 'revisar', 'critico', 'sin_datos'].includes(x.semaforo)) && sum(vj.semaforo_resumen, x => x.viajes) === vj.kpis.viajes);
    check('semáforo coherente con la merma', vj.viajes.every(x => x.semaforo === 'sin_datos' || (x.semaforo === 'ok') === (Math.abs(x.pct_merma_au) <= 2)));
    check('serie mensual: 24 meses y Σ viajes = KPI', vj.series.por_mes.length === 24 && sum(vj.series.por_mes, x => x.viajes) === vj.kpis.viajes);
    check('alertas bien formadas', alertasOk(vj.alertas));

    console.log('\n===== TRAZABILIDAD DE LOTE =====');
    const ids = proc.j.data.lotes_recientes.map(l => l.id);
    check('hay lotes para probar', ids.length > 0);
    let conViaje = null;
    for (const id of ids) {
        r = await req('GET', `/informes/trazabilidad/lote/${id}`);
        check(`lote ${id}: 200`, r.status === 200 && r.j?.success === true, `status=${r.status}`);
        if (r.status !== 200) continue;
        const t = r.j.data, e = t.etapas;
        check(`lote ${id}: estructura completa`, t.lote && e && t.oro && t.costos && t.tiempos && Array.isArray(t.viajes) && Array.isArray(t.advertencias));
        check(`lote ${id}: vendido = despachado + en viaje armado`, near(e.vendido.total_ton_secas, e.vendido.despachado_ton_secas + e.vendido.en_viaje_armado_ton_secas, 0.001));
        check(`lote ${id}: diferencia = concentrado − vendido − queda`, near(e.diferencia_ton_secas, e.concentrado_producido_ton_secas - e.vendido.total_ton_secas - e.queda_en_canoa_ton_secas, 0.001));
        // Si el dato es incoherente (aporta más de lo que pesó la entrada) debe venir una advertencia; si no, aportado ≤ recibido.
        check(`lote ${id}: aportado ≤ recibido, o advertencia que lo explique`,
            e.aportado_al_lote_ton_secas <= e.recibido.ton_secas + 0.001 || t.advertencias.some(a => a.includes('toneladas aportadas')));
        const tm = t.tiempos, tramos = [tm.dias_acopio, tm.dias_proceso, tm.dias_a_viaje];
        check(`lote ${id}: días total = suma de tramos (si están completos y son válidos)`,
            tramos.some(v => v === null || v < 0) || tm.dias_total === tramos[0] + tramos[1] + tramos[2], `total=${tm.dias_total}`);
        if (!conViaje && t.viajes.length) conViaje = t;
    }
    if (conViaje) {
        // Coherencia con el reporte oficial de material (misma fuente de cálculo)
        const det = await req('GET', `/material/reportes/lote/${conViaje.lote.id}`);
        check('merma de Au igual a la del reporte de material', det.status === 200 && near(det.j.data.merma.merma_au, conViaje.oro.merma_g, 0.01), `${det.j?.data?.merma?.merma_au} vs ${conViaje.oro.merma_g}`);
        check('viajes del lote listados', conViaje.viajes.length > 0 && conViaje.viajes.every(v => v.numero_viaje && v.estado));
    } else { console.log('  ⚠ ningún lote reciente tiene viaje: se omite el cruce con el reporte de material'); }

    const fallos = results.filter(x => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach(f => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
