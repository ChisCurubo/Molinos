/**
 * Test de la PAGINACIÓN de GET /material/entradas (de 20 en 20).
 * Solo lectura. Contrato: { success, data: [...], meta: { pagina, por_pagina, total, paginas } }.
 *
 * Requisitos: server en :3005.   Uso: node tests/material/entradas_paginacion.endpoints.test.mjs
 */
import mysql from 'mysql2/promise';
import 'dotenv/config';

const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;

const results = [];
function check(name, cond, detail = '') {
    results.push({ name, ok: !!cond });
    console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`);
    return !!cond;
}
let COOKIE = '';
async function req(p, auth = true) {
    const r = await fetch(BASE + p, { headers: auth && COOKIE ? { Cookie: COOKIE } : {} });
    const t = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    if (t) COOKIE = t;
    let j; try { j = await r.json(); } catch { j = null; }
    return { status: r.status, j };
}
async function login() {
    const r = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PASS }) });
    const t = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    COOKIE = t || '';
    return r.status;
}

async function main() {
    console.log('\n===== AUTENTICACIÓN =====');
    check('login', (await login()) === 200 && !!COOKIE);

    const db = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, port: process.env.DB_PORT });
    try {
        const [[{ n: totalSql }]] = await db.query('SELECT COUNT(*) n FROM material_planta_entrada mpe JOIN mina mi ON mi.id = mpe.id_mina JOIN tipos_material tm ON tm.id = mpe.id_tipo_material');
        console.log(`\n===== POR DEFECTO: 20 en 20 (total en BD: ${totalSql}) =====`);
        let r = await req('/material/entradas');
        check('200 con data (arreglo) y meta', r.status === 200 && Array.isArray(r.j?.data) && !!r.j?.meta, `status=${r.status}`);
        const m = r.j.meta;
        check('por defecto trae 20 filas', r.j.data.length === Math.min(20, totalSql), `filas=${r.j.data.length}`);
        check('meta: pagina 1, por_pagina 20', m.pagina === 1 && m.por_pagina === 20);
        check('meta.total = SQL independiente', m.total === totalSql, `meta=${m.total} sql=${totalSql}`);
        check('meta.paginas = ceil(total/20)', m.paginas === Math.max(1, Math.ceil(totalSql / 20)), `paginas=${m.paginas}`);

        console.log('\n===== RECORRER TODAS LAS PÁGINAS =====');
        const ids = []; let pagina = 1, paginas = m.paginas, okPag = true;
        for (; pagina <= paginas; pagina++) {
            const x = await req(`/material/entradas?pagina=${pagina}&por_pagina=20`);
            if (x.status !== 200 || x.j.meta.pagina !== pagina) { okPag = false; break; }
            ids.push(...x.j.data.map((f) => f.id));
        }
        check('todas las páginas responden 200 y su número', okPag, `páginas=${paginas}`);
        check('suma de páginas = total (sin faltantes)', ids.length === totalSql, `ids=${ids.length}`);
        check('sin filas repetidas entre páginas', new Set(ids).size === ids.length);
        const legado = await req('/material/entradas?limit=5000&offset=0');
        check('mismo orden que traer todo de una vez', JSON.stringify(legado.j.data.map((f) => f.id)) === JSON.stringify(ids));

        console.log('\n===== PARÁMETROS =====');
        r = await req('/material/entradas?por_pagina=5&pagina=3');
        check('por_pagina=5 pagina=3', r.j.data.length === Math.min(5, Math.max(0, totalSql - 10)) && r.j.meta.pagina === 3 && r.j.meta.por_pagina === 5 && r.j.meta.paginas === Math.ceil(totalSql / 5));
        r = await req(`/material/entradas?pagina=${paginas + 5}`);
        check('página pasada del final → data vacía y meta intacta', r.status === 200 && r.j.data.length === 0 && r.j.meta.total === totalSql);
        for (const [etiqueta, q] of [['pagina=0', 'pagina=0'], ['pagina=abc', 'pagina=abc'], ['por_pagina=0', 'por_pagina=0'], ['por_pagina=101 (tope 100)', 'por_pagina=101'],
            ['orden inválido', 'orden=drop_table'], ['fecha mal formada', 'fechaDesde=2026/01/01'], ['limit=0 (legado)', 'limit=0']]) {
            const x = await req(`/material/entradas?${q}`);
            check(`${etiqueta} → 400`, x.status === 400 && x.j?.success === false && !!x.j?.requestId, `status=${x.status}`);
        }
        r = await req('/material/entradas?por_pagina=100');
        check('por_pagina=100 (tope) → 200', r.status === 200 && r.j.meta.por_pagina === 100);

        console.log('\n===== ORDEN =====');
        r = await req('/material/entradas?por_pagina=100&orden=numero_volqueta');
        let asc = true; for (let i = 1; i < r.j.data.length; i++) if (r.j.data[i - 1].numero_volqueta > r.j.data[i].numero_volqueta) asc = false;
        check('orden=numero_volqueta ascendente', r.status === 200 && asc);
        r = await req('/material/entradas?por_pagina=100&orden=-peso_llegada_planta');
        let desc = true; for (let i = 1; i < r.j.data.length; i++) if (Number(r.j.data[i - 1].peso_llegada_planta) < Number(r.j.data[i].peso_llegada_planta)) desc = false;
        check('orden=-peso_llegada_planta descendente', r.status === 200 && desc);

        console.log('\n===== FILTROS (el total se recalcula) =====');
        const [[est]] = await db.query("SELECT mpe.estado AS estado, COUNT(*) n FROM material_planta_entrada mpe JOIN mina mi ON mi.id = mpe.id_mina JOIN tipos_material tm ON tm.id = mpe.id_tipo_material GROUP BY mpe.estado ORDER BY n DESC LIMIT 1");
        r = await req(`/material/entradas?estado=${est.estado}`);
        check(`estado=${est.estado}: total = SQL`, r.j.meta.total === Number(est.n), `meta=${r.j.meta.total} sql=${est.n}`);
        const [[rango]] = await db.query("SELECT COUNT(*) n FROM material_planta_entrada mpe JOIN mina mi ON mi.id = mpe.id_mina JOIN tipos_material tm ON tm.id = mpe.id_tipo_material WHERE mpe.fecha_llegada BETWEEN '2026-02-01' AND '2026-02-28'");
        r = await req('/material/entradas?fechaDesde=2026-02-01&fechaHasta=2026-02-28');
        check('rango de fechas: total = SQL', r.j.meta.total === Number(rango.n), `meta=${r.j.meta.total} sql=${rango.n}`);

        const base = (await req('/material/entradas?por_pagina=1')).j.data[0];
        const termino = (base.minero_alias || base.minero || base.mina || '').slice(0, 5);
        r = await req(`/material/entradas?por_pagina=100&q=${encodeURIComponent(termino)}`);
        const todosCoinciden = r.j.data.every((f) => [f.minero, f.minero_alias, f.mina, f.placa, f.dueno_volqueta, String(f.numero_volqueta)].some((v) => String(v ?? '').toLowerCase().includes(termino.toLowerCase())));
        check(`q="${termino}": todas las filas coinciden y total ≤ general`, r.status === 200 && r.j.data.length > 0 && todosCoinciden && r.j.meta.total <= totalSql, `total=${r.j.meta.total}`);
        r = await req('/material/entradas?q=%25%27%3B--');
        check('q con caracteres raros no rompe (200)', r.status === 200);
        r = await req('/material/entradas?q=zzzzzzzz_no_existe');
        check('q sin resultados → data [] total 0 paginas 1', r.j.data.length === 0 && r.j.meta.total === 0 && r.j.meta.paginas === 1);

        console.log('\n===== MODO LEGADO (front actual: limit=1000) =====');
        r = await req('/material/entradas?limit=1000&offset=0');
        check('limit=1000 sigue trayendo todo (hasta 1000)', r.status === 200 && r.j.data.length === Math.min(1000, totalSql), `filas=${r.j.data.length}`);
        r = await req('/material/entradas?limit=10&offset=10');
        check('limit/offset se respetan y meta los refleja', r.j.data.length === Math.min(10, Math.max(0, totalSql - 10)) && r.j.meta.pagina === 2 && r.j.meta.por_pagina === 10);
        r = await req('/material/entradas?limit=10&pagina=2&por_pagina=20');
        check('si vienen pagina/por_pagina, limit se ignora', r.j.meta.por_pagina === 20 && r.j.meta.pagina === 2);

        console.log('\n===== SEGURIDAD =====');
        r = await req('/material/entradas', false);
        check('sin sesión → 401', r.status === 401);
    } finally { await db.end(); }

    const fallos = results.filter((x) => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach((f) => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
