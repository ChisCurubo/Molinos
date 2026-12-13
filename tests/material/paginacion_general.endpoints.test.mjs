import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Paginación general (middleware paginable): solo lectura, contra :3005.
 * Uso: node tests/material/paginacion_general.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;
let COOKIE = '', fallos = 0;
const check = (n, c, d = '') => { if (!c) fallos++; console.log(`  ${c ? '✅' : '❌'} ${n} ${d}`); };
const get = async (p) => { const r = await fetch(BASE + p, { headers: { Cookie: COOKIE } }); let j = null; try { j = await r.json(); } catch {} return { s: r.status, j }; };

// [ruta, ¿el arreglo vive en data (true) o en data.<campo>?]
const RUTAS = [
  ['/material/viajes'], ['/material/agua/viajes?desde=2020-01-01&hasta=2030-01-01'], ['/material/concentrado'], ['/material/concentrado/procesamiento'],
  ['/material/inventario/crudo'], ['/material/inventario/concentrado'], ['/material/analisis'],
  ['/pagos/vistas/libro-gastos'], ['/pagos/ingresos'], ['/pagos/gastos-directos'], ['/pagos/material'], ['/pagos/mulas'],
  ['/pagos/combustible'], ['/pagos/anticipos'], ['/pagos/alquileres'], ['/pagos/impuestos/aplicados'],
  ['/pagos/retenciones/aplicadas'], ['/inventario-productos/movimientos'], ['/nomina/turnos'],
  ['/nomina/empleados/liquidaciones'], ['/nomina/empleados/bonos'],
];
const SQL = ['/pagos/cxp/mensual', '/pagos/cxc/mensual', '/pagos/agua/abonos', '/pagos/flete/abonos', '/pagos/mulas/abonos', '/pagos/alquileres/abonos', '/pagos/combustible/pagos/abonos', '/pagos/material/abonos'];

const filas = (d) => Array.isArray(d) ? d : Object.values(d ?? {}).find(Array.isArray) ?? [];
const idDe = (r) => r?.id ?? Object.entries(r ?? {}).find(([k]) => /^id/.test(k))?.[1];

const l = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PASS }) });
COOKIE = (l.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('token=')) ?? '';
check('login', l.status === 200 && COOKIE);

for (const [ruta] of RUTAS) {
  console.log('\n' + ruta);
  const sin = await get(ruta);
  check('sin pagina → sin meta (comportamiento actual)', sin.s === 200 && !sin.j?.meta, `status=${sin.s}`);
  const p1 = await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=1&por_pagina=5`);
  check('pagina=1 → 200 con meta', p1.s === 200 && p1.j?.meta?.por_pagina === 5, `status=${p1.s} ${JSON.stringify(p1.j?.meta)}`);
  if (p1.j?.meta) {
    const n = filas(p1.j.data).length;
    check('filas ≤ por_pagina y total ≥ filas', n <= 5 && p1.j.meta.total >= n, `n=${n} total=${p1.j.meta.total}`);
    check('total coincide con "sin pagina"', p1.j.meta.total === filas(sin.j?.data).length, `${p1.j.meta.total} vs ${filas(sin.j?.data).length}`);
    if (p1.j.meta.paginas > 1) {
      const p2 = await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=2&por_pagina=5`);
      const a = new Set(filas(p1.j.data).map(idDe)), solapa = filas(p2.j?.data).some((r) => idDe(r) !== undefined && a.has(idDe(r)));
      check('página 2 no repite filas de la 1', p2.s === 200 && !solapa);
    }
  }
  check('pagina=0 → 400', (await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=0`)).s === 400);
  check('por_pagina=101 → 400', (await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=1&por_pagina=101`)).s === 400);
  check('orden inválido → 400 (si hay filas)', !p1.j?.meta?.total || (await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=1&orden=zzz_no_existe`)).s === 400);
}
for (const ruta of SQL) {
  console.log('\n' + ruta);
  const a = await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=1&por_pagina=100`);
  check('por_pagina=100 permitido con meta', a.s === 200 && a.j?.meta?.por_pagina === 100, `status=${a.s} ${JSON.stringify(a.j?.meta)}`);
  const v = await get(`${ruta}${ruta.includes('?') ? '&' : '?'}page=1&limit=10`);
  check('alias viejo page/limit sigue con `pagination`', v.s === 200 && !!v.j?.data?.pagination);
  check('por_pagina=101 → 400', (await get(`${ruta}${ruta.includes('?') ? '&' : '?'}pagina=1&por_pagina=101`)).s === 400);
}
console.log(fallos ? `\n❌ ${fallos} fallos` : '\n✅ todo OK');
process.exit(fallos ? 1 : 0);
