import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Dashboards de GESTIÓN (Juliana y Ángela): gastos por sección, ingresos, préstamos, impuestos y resumen financiero.
 * Solo lectura. Cruza contra el flujo de caja oficial. Requisitos: server en :3005.
 * Uso: node tests/informes/gestion.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;
const ANIO = Number(process.env.ANIO || 2026);
const RANGO = `?desde=${ANIO}-01-01&hasta=${ANIO}-12-31`;
const D = ['gastos', 'ingresos', 'prestamos', 'impuestos', 'resumen-financiero'];

let COOKIE = '', fallos = 0;
const check = (name, cond, detail = '') => { if (!cond) fallos++; console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); };
const near = (a, b, eps = 1) => Math.abs(Number(a) - Number(b)) <= eps;
async function req(p, body, auth = true) {
    const r = await fetch(BASE + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(auth && COOKIE ? { Cookie: COOKIE } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => null);
    const t = (r.headers.getSetCookie?.() ?? []).map(c => c.split(';')[0]).find(c => c.startsWith('token='));
    if (t) COOKIE = t;
    return { status: r.status, j };
}
const alertasOk = a => Array.isArray(a) && a.every(x => x.nivel && x.codigo && x.mensaje);

for (const d of D) check(`${d}: sin sesión → 401`, (await req(`/informes/dashboard/${d}`, undefined, false)).status === 401);
check('login', (await req('/auth/login', { username: USER, password: PASS })).status === 200 && !!COOKIE);
for (const d of D) {
    check(`${d}: fecha inválida → 400`, (await req(`/informes/dashboard/${d}?desde=2026-13-01`)).status === 400);
    check(`${d}: desde > hasta → 400`, (await req(`/informes/dashboard/${d}?desde=2026-06-01&hasta=2026-01-01`)).status === 400);
}

const get = async d => { const r = await req(`/informes/dashboard/${d}${RANGO}`); check(`${d}: 200`, r.status === 200, `status=${r.status}`); return r.j?.data ?? {}; };
const [g, i, p, im, rs] = await Promise.all(D.map(get));
const fc = (await req(`/pagos/vistas/flujo-caja/anual?anio=${ANIO}`)).j?.data ?? {};

console.log('\n== GASTOS');
const sum = (a, f) => a.reduce((s, x) => s + Number(f(x) || 0), 0);
check('secciones suman el causado', near(sum(g.por_seccion, s => s.causado), g.kpis.gasto_causado));
check('% por sección suma ~100', near(sum(g.por_seccion, s => s.pct_causado), 100, 0.5));
check('categorías de cada sección suman la sección', g.por_seccion.every(s => near(sum(s.categorias, c => c.causado), s.causado)));
check('operativo+inversión+financiero = causado', near(g.kpis.gasto_operativo + g.kpis.inversion + g.kpis.financiero, g.kpis.gasto_causado));
check('pagado = gastos del flujo oficial', near(g.kpis.gasto_pagado, fc.gastos_total), `${g.kpis.gasto_pagado} vs ${fc.gastos_total}`);
check('alertas con forma', alertasOk(g.alertas));

console.log('\n== INGRESOS');
check('ingresos = flujo oficial', near(i.kpis.ingresos, fc.ingresos_total), `${i.kpis.ingresos} vs ${fc.ingresos_total}`);
check('% por fuente suma ~100 (o 0 sin ingresos)', i.kpis.ingresos === 0 || near(sum(i.por_fuente, f => f.pct), 100, 0.5));
check('alertas con forma', alertasOk(i.alertas));

console.log('\n== PRÉSTAMOS / IMPUESTOS / RESUMEN');
check('préstamos: deuda ≥ 0', p.kpis.deuda_financiera >= 0);
check('préstamos: listas', Array.isArray(p.prestamos_financieros) && Array.isArray(p.prestamos_empleados));
check('impuestos: 4x1000 numérico', typeof im.kpis.impuesto_4x1000 === 'number');
check('resumen: caja = flujo oficial', near(rs.posicion.saldo_caja_al_cierre, fc.saldo_anio));
check('alertas con forma', alertasOk(p.alertas) && alertasOk(im.alertas) && alertasOk(rs.alertas));

console.log(fallos ? `\n❌ ${fallos} fallos` : '\n✅ todo OK');
process.exit(fallos ? 1 : 0);
