import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Test de los dashboards de PAGOS y NÓMINA (/informes/dashboard/pagos y /nomina). Solo lectura, no crea datos.
 * Cruza los números contra el flujo de caja oficial (/pagos/vistas/flujo-caja/anual) y contra el dashboard de Material.
 * Para probar el SQL de nómina con liquidaciones (la BD hoy no tiene ninguna) ver finanzas_rollback.test.ts.
 *
 * Requisitos: server en :3005.   Uso: node tests/informes/finanzas.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;
const ANIO = Number(process.env.ANIO || 2026);
const RANGO = `?desde=${ANIO}-01-01&hasta=${ANIO}-12-31`;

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
    for (const d of ['pagos', 'nomina']) { const r = await req('GET', `/informes/dashboard/${d}`, undefined, false); check(`${d}: sin sesión → 401`, r.status === 401, `status=${r.status}`); }
    let r = await req('POST', '/auth/login', { username: USER, password: PASS });
    check('login', r.status === 200 && !!COOKIE);
    for (const d of ['pagos', 'nomina']) {
        r = await req('GET', `/informes/dashboard/${d}?desde=2026-13-01`); check(`${d}: fecha inválida → 400`, r.status === 400);
        r = await req('GET', `/informes/dashboard/${d}?desde=2026-06-01&hasta=2026-01-01`); check(`${d}: desde > hasta → 400`, r.status === 400);
        r = await req('GET', `/informes/dashboard/${d}?desde=2010-01-01&hasta=2026-01-01`); check(`${d}: rango > 5 años → 400`, r.status === 400);
    }

    console.log(`\n===== PAGOS (${ANIO}) =====`);
    r = await req('GET', `/informes/dashboard/pagos${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true, `status=${r.status}`);
    const p = r.j.data, k = p.kpis;
    check('kpis numéricos', ['ingresos', 'gastos', 'saldo_rango', 'saldo_final', 'cxp_saldo', 'cxp_valor_total', 'cxp_pagado', 'prestamos_saldo'].every(x => esNum(k[x])));
    check('saldo del rango = ingresos − gastos', near(k.saldo_rango, k.ingresos - k.gastos, 0.05));
    check('saldo final = saldo inicial + saldo del rango', near(k.saldo_final, k.saldo_inicial + k.saldo_rango, 0.05));
    const fl = p.series.flujo_por_mes;
    check('flujo: 12 meses completos', fl.length === 12 && fl[0].mes === `${ANIO}-01` && fl[11].mes === `${ANIO}-12`);
    check('flujo: Σ ingresos y Σ gastos = KPI', near(sum(fl, x => x.ingresos), k.ingresos, 0.05) && near(sum(fl, x => x.gastos), k.gastos, 0.05));
    check('flujo: el acumulado del último mes = saldo final', near(fl[11].saldo_acumulado, k.saldo_final, 0.05));
    check('flujo: acumulado coherente mes a mes', fl.every((x, i) => near(x.saldo_acumulado, (i === 0 ? k.saldo_inicial : fl[i - 1].saldo_acumulado) + x.saldo_mes, 0.05)));
    check('gastos por categoría suman los gastos', near(sum(p.gastos_por_categoria, x => x.total), k.gastos, 0.05));
    check('gastos por cuenta bancaria suman los gastos', near(sum(p.gastos_por_cuenta_bancaria, x => x.total), k.gastos, 0.05));
    check('métodos de dinero real suman los gastos', near(sum(p.pagos_por_metodo.filter(m => m.dinero_real), x => x.valor), k.gastos, 0.05));
    check('compensaciones = métodos que no son dinero real', near(sum(p.pagos_por_metodo.filter(m => !m.dinero_real), x => x.valor), k.compensaciones_internas, 0.05));
    check('cxp: valor − pagado = saldo', near(k.cxp_valor_total - k.cxp_pagado, k.cxp_saldo, 0.05));
    check('antigüedad: Σ saldo = saldo de CxP', near(sum(p.antiguedad_saldos, x => x.saldo), k.cxp_saldo, 0.05));
    check('saldo por categoría: Σ = saldo de CxP', near(sum(p.saldo_por_categoria, x => x.saldo), k.cxp_saldo, 0.05));
    check('vencido ≤ saldo y por vencer ≤ saldo', k.cxp_saldo_vencido <= k.cxp_saldo + 0.01 && k.cxp_saldo_por_vencer_30d <= k.cxp_saldo + 0.01);
    check('mayores acreedores ≤ 10, ordenados y con saldo > 0', p.mayores_acreedores.length <= 10 && p.mayores_acreedores.every((a, i, arr) => a.saldo > 0 && (i === 0 || arr[i - 1].saldo >= a.saldo)));
    check('próximos vencimientos: vencida ⇔ días < 0 y ordenados por fecha', p.proximos_vencimientos.every((v, i, arr) => v.vencida === (v.dias_para_vencer < 0) && (i === 0 || arr[i - 1].fecha_limite <= v.fecha_limite)));
    check('cuentas vencidas del KPI ≥ vencimientos vencidos listados', k.cxp_cuentas_vencidas >= p.proximos_vencimientos.filter(v => v.vencida).length || p.proximos_vencimientos.length === 10);
    check('préstamos: saldo del KPI = Σ saldos listados', near(k.prestamos_saldo, sum(p.prestamos_financieros, x => x.saldo_pendiente), 0.05));
    check('alertas bien formadas', alertasOk(p.alertas));

    console.log('\n===== PAGOS: cruce con el FLUJO DE CAJA OFICIAL =====');
    const oficial = await req('GET', `/pagos/vistas/flujo-caja/anual?anio=${ANIO}`);
    check('flujo de caja anual oficial responde', oficial.status === 200, `status=${oficial.status}`);
    const of = oficial.j?.data;
    if (of) {
        check('ingresos del año = flujo oficial', near(k.ingresos, of.ingresos_total, 0.05), `${k.ingresos} vs ${of.ingresos_total}`);
        check('gastos del año = flujo oficial', near(k.gastos, of.gastos_total, 0.05), `${k.gastos} vs ${of.gastos_total}`);
        check('cada mes coincide con el flujo oficial', of.meses.every((m, i) => near(fl[i].ingresos, m.ingresos, 0.05) && near(fl[i].gastos, m.gastos, 0.05)));
    }

    console.log('\n===== PAGOS: cruce con el dashboard de MATERIAL =====');
    const mat = await req('GET', `/informes/dashboard/material${RANGO}`);
    check('dashboard de material responde', mat.status === 200);
    for (const c of ['material', 'flete', 'agua']) {
        const a = p.pagos_operativos[c], b = mat.j.data.pagos[c];
        check(`pagos operativos de ${c} = los del dashboard de material`, near(a.valor, b.valor, 0.05) && near(a.pagado, b.pagado, 0.05) && near(a.saldo, b.saldo, 0.05) && a.registros === b.registros, `${a.saldo} vs ${b.saldo}`);
    }

    console.log(`\n===== NÓMINA (${ANIO}) =====`);
    r = await req('GET', `/informes/dashboard/nomina${RANGO}`);
    check('200', r.status === 200 && r.j?.success === true, `status=${r.status}`);
    const n = r.j.data, nk = n.kpis;
    check('kpis numéricos', ['empleados_registrados', 'liquidaciones', 'bruto', 'neto', 'turnos', 'horas_trabajadas'].every(x => esNum(nk[x])));
    check('devengado = bruto + bonos', near(nk.devengado, nk.bruto + nk.bonos, 0.05));
    check('descuentos = préstamo + seguridad social + otros', near(nk.descuentos, nk.descuento_prestamo + nk.seguridad_social + nk.otros_descuentos, 0.05));
    check('neto = devengado − descuentos', near(nk.neto, nk.devengado - nk.descuentos, 0.05));
    check('confirmadas + borradores = liquidaciones', nk.confirmadas + nk.borradores === nk.liquidaciones);
    check('quincenas: 24 meses × 2 = 24 por año', n.series.por_quincena.length === 24 && n.series.por_quincena[0].quincena === `${ANIO}-01-Q1` && n.series.por_quincena[23].quincena === `${ANIO}-12-Q2`);
    check('Σ quincenas = KPI (liquidaciones y neto)', sum(n.series.por_quincena, x => x.liquidaciones) === nk.liquidaciones && near(sum(n.series.por_quincena, x => x.neto), nk.neto, 0.05));
    check('por tipo de pago: Σ neto = KPI', near(sum(n.distribuciones.por_tipo_pago, x => x.neto), nk.neto, 0.05));
    check('turnos: Σ por tipo = KPI', sum(n.distribuciones.turnos_por_tipo, x => x.turnos) === nk.turnos);
    check('turnos: 12 meses completos y Σ = KPI', n.series.turnos_por_mes.length === 12 && sum(n.series.turnos_por_mes, x => x.turnos) === nk.turnos);
    check('horas: Σ por mes = KPI', near(sum(n.series.turnos_por_mes, x => x.horas), nk.horas_trabajadas, 0.05));
    check('ausentismo coherente', nk.turnos > 0 ? near(nk.ausentismo_pct, (nk.ausencias / nk.turnos) * 100, 0.1) : nk.ausentismo_pct === null);
    check('bonos: Σ por mes = KPI', near(sum(n.series.bonos_por_mes, x => x.valor), nk.bonos_registrados, 0.05) && sum(n.series.bonos_por_mes, x => x.bonos) === nk.bonos_cantidad);
    check('top empleados ≤ 10 y ordenado por neto desc', n.top_empleados.length <= 10 && n.top_empleados.every((e, i, a) => i === 0 || a[i - 1].neto >= e.neto));
    check('alertas bien formadas', alertasOk(n.alertas));
    check('sin liquidaciones pero con turnos → avisa', !(nk.liquidaciones === 0 && nk.turnos > 0) || n.alertas.some(a => a.codigo === 'TURNOS_SIN_LIQUIDACION'));

    const fallos = results.filter(x => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach(f => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
