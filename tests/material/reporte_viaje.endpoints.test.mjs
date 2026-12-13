import 'dotenv/config'; // lee LOGIN_USER / LOGIN_PASS del .env (nunca van en el código)
/**
 * Test de endpoints del REPORTE DE VIAJE (INF + COSTEO + DETALLADOS) y de PESO FINAL (SGS).
 *  - Reportes: solo lectura sobre los viajes reales de la BD; se verifican invariantes (sumas, anti doble conteo).
 *  - Peso final: crea un viaje AISLADO (ZZ_TEST), prueba CRUD + 409 por duplicado, y lo borra.
 *
 * Requisitos: server en :3005.   Uso: node tests/material/reporte_viaje.endpoints.test.mjs
 */
const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER;
const PASS = process.env.LOGIN_PASS;

const near = (a, b, eps = 0.05) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
function check(name, cond, detail = '') {
    results.push({ name, ok: !!cond });
    console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`);
    return !!cond;
}
let TOKEN = '';
let COOKIE = '';
async function req(method, p, body) {
    const r = await fetch(BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}), ...(COOKIE ? { Cookie: COOKIE } : {}) },
        body: body ? JSON.stringify(body) : undefined
    });
    let j; try { j = await r.json(); } catch { j = null; }
    // El login deja el token en una cookie httpOnly (no en el cuerpo, salvo TOKEN_EN_BODY).
    const sc = r.headers.getSetCookie?.() ?? [];
    const t = sc.map(c => c.split(';')[0]).find(c => c.startsWith('token='));
    if (t) COOKIE = t;
    return { status: r.status, j };
}
const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);

async function main() {
    console.log('\n===== AUTENTICACIÓN =====');
    let r = await req('POST', '/auth/login', { username: USER, password: PASS });
    TOKEN = r.j?.data?.token || '';
    check('login entrega token (cookie o body)', r.status === 200 && (!!TOKEN || !!COOKIE), `status=${r.status}`);
    if (!TOKEN && !COOKIE) throw new Error('Sin token');

    console.log('\n===== VALIDACIONES =====');
    r = await req('GET', '/material/reportes/viajes');
    check('sin filtros → 400', r.status === 400, `status=${r.status}`);
    r = await req('GET', '/material/reportes/viajes?ids=abc');
    check('ids inválidos → 400', r.status === 400, `status=${r.status}`);
    r = await req('GET', '/material/reportes/viajes?desde=2026/01/01');
    check('fecha mal formada → 400', r.status === 400, `status=${r.status}`);
    r = await req('GET', '/material/reportes/viajes?ids=999999');
    check('viaje inexistente → 404', r.status === 404, `status=${r.status}`);
    r = await req('GET', '/material/reportes/viajes?desde=2020-01-01&maquila=xx');
    check("maquila inválida → 400", r.status === 400, `status=${r.status}`);
    r = await req('GET', '/material/reportes/lote/999999');
    check('lote inexistente → 404', r.status === 404, `status=${r.status}`);

    console.log('\n===== CONSOLIDADO (todos los viajes) =====');
    r = await req('GET', '/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&detallado=1');
    check('consolidado 200', r.status === 200, `status=${r.status}`);
    const rep = r.j?.data;
    const viajes = rep?.viajes ?? [];
    check('trae viajes', viajes.length > 0, `n=${viajes.length}`);
    const conLineas = viajes.filter(v => v.costeo.filas.length > 0);

    check('consolidado.maquila = Σ viajes', near(rep.consolidado.costeo.maquila, sum(viajes, v => v.costeo.totales.maquila), 0.5));
    check('consolidado.valor = Σ viajes', near(rep.consolidado.costeo.valor_con_gastos, sum(viajes, v => v.costeo.totales.valor_con_gastos), 0.5));
    check('consolidado.gramos Au = Σ viajes', near(rep.consolidado.inf.totales.gramos_au, sum(viajes, v => v.inf.totales.gramos_au), 0.01));
    for (const v of viajes) {
        const t = v.costeo.totales;
        if (!near(t.total_viaje, t.valor_con_gastos + t.maquila, 0.02)) { check(`viaje ${v.viaje.numero_viaje}: total = material + maquila`, false); break; }
    }
    check('cada viaje: total = material + maquila', true);

    console.log('\n===== ANTI DOBLE CONTEO (por lote, maquila proporcional) =====');
    const lotes = rep.detallados ?? [];
    check('detallados por lote presentes', lotes.length > 0, `n=${lotes.length}`);
    let okLotes = true, detalleMal = '';
    for (const d of lotes) {
        const p = d.parametros_reparto;
        const vendidoCosto = sum(d.reparto.filter(x => !x.es_remanente), x => x.costo);
        const vendidoMaq = sum(d.reparto.filter(x => !x.es_remanente), x => x.maquila);
        // vendido + saldo nunca debe superar el costo / la maquila del lote
        if (vendidoCosto > p.costo_material_lote + 1 || vendidoMaq > p.maquila_lote + 1) { okLotes = false; detalleMal = d.lote.codigo; break; }
        // y cuando no queda saldo, debe sumar exactamente el costo del lote
        if (p.queda_t < 0.0001 && p.vendido_t > 0 && !near(vendidoCosto, p.costo_material_lote, 1)) { okLotes = false; detalleMal = d.lote.codigo + ' (lote agotado no suma)'; break; }
    }
    check('Σ costo/maquila vendido ≤ lote (sin doble conteo)', okLotes, detalleMal);

    console.log('\n===== REPORTE DE UN VIAJE =====');
    const v1 = conLineas[0];
    if (v1) {
        r = await req('GET', `/material/reportes/viaje/${v1.viaje.id}`);
        check('viaje 200', r.status === 200, `status=${r.status}`);
        const d = r.j?.data;
        check('trae inf / costeo / detallados', !!d?.inf && !!d?.costeo && Array.isArray(d?.detallados));
        check('inf.lotes = costeo.filas', d.inf.lotes.length === d.costeo.filas.length);
        const g = await req('GET', `/material/reportes/viaje/${v1.viaje.id}?maquila=guardada`);
        check('modo guardada 200', g.status === 200 && g.j?.data?.costeo?.modo_maquila === 'guardada');
        const viajeApi = await req('GET', `/material/viajes/${v1.viaje.id}`);
        check('modo guardada = maquila persistida del viaje',
            near(g.j.data.costeo.totales.maquila, viajeApi.j?.data?.maquila_total, 0.5),
            `rep=${g.j.data.costeo.totales.maquila} bd=${viajeApi.j?.data?.maquila_total}`);
        const idLote = d.detallados[0]?.lote?.id;
        if (idLote) {
            r = await req('GET', `/material/reportes/lote/${idLote}`);
            check('detallado de lote 200', r.status === 200 && Array.isArray(r.j?.data?.volquetas));
            const vq = r.j.data.volquetas[0];
            if (vq) check('volqueta: ton_seca = peso − humedad', near(vq.ton_seca, vq.peso - vq.ton_humedad, 0.001));
        }
        const dos = conLineas.slice(0, 2).map(x => x.viaje.id).join(',');
        r = await req('GET', `/material/reportes/viajes?ids=${dos}`);
        check('ids=a,b → solo esos viajes', r.status === 200 && r.j.data.total_viajes === dos.split(',').length, `ids=${dos}`);
    } else {
        console.log('  (sin viajes con líneas: se omiten estas pruebas)');
    }

    console.log('\n===== FILTRO POR MINERO (consolidado) =====');
    r = await req('GET', '/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&id_minero=abc');
    check('id_minero inválido → 400', r.status === 400, `status=${r.status}`);
    r = await req('GET', '/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&id_minero=999999');
    check('minero sin aportes → 200 vacío', r.status === 200 && r.j.data.total_viajes === 0, `status=${r.status}`);
    const cat = (await req('GET', '/material/catalogo/mineros')).j?.data ?? [];
    const acum = { valor: 0, maquila: 0, excedente: 0, au: 0, ag: 0, secas: 0, comprados: 0 };
    let conAportes = 0, primero = null;
    for (const m of cat) {
        const x = await req('GET', `/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&id_minero=${m.id}&detallado=1`);
        if (x.status !== 200) { check(`minero ${m.id} responde 200`, false, `status=${x.status}`); continue; }
        const d = x.j.data;
        if (d.total_viajes > 0) { conAportes++; primero = primero ?? d; }
        acum.valor += d.consolidado.costeo.valor_con_gastos; acum.maquila += d.consolidado.costeo.maquila;
        acum.excedente += d.consolidado.costeo.excedente;
        acum.au += d.consolidado.costeo.gramos_au_venta; acum.ag += d.consolidado.costeo.gramos_ag_venta;
        acum.secas += d.consolidado.costeo.concentrado_t;
        acum.comprados += d.consolidado.inf.conciliacion.gramos_au_comprados;
    }
    const T = rep.consolidado;
    // Lotes sin volquetas vinculadas (p. ej. los de remanente) no pertenecen a ningún minero.
    const huerf = (rep.detallados ?? []).filter(d => d.volquetas.length === 0)
        .flatMap(d => d.reparto.filter(x => !x.es_remanente));
    const huAu = sum(huerf, x => x.gramos_au), huAg = sum(huerf, x => x.gramos_ag), huT = sum(huerf, x => x.vendido_t);
    check('hay mineros con aportes', conAportes > 0, `n=${conAportes}`);
    check('Σ mineros = total: valor con gastos', near(acum.valor, T.costeo.valor_con_gastos, 5), `Σ=${acum.valor.toFixed(2)} total=${T.costeo.valor_con_gastos}`);
    check('Σ mineros = total: maquila', near(acum.maquila, T.costeo.maquila, 5), `Σ=${acum.maquila.toFixed(2)} total=${T.costeo.maquila}`);
    check('Σ mineros = total: excedente', near(acum.excedente, T.costeo.excedente, 5), `Σ=${acum.excedente.toFixed(2)} total=${T.costeo.excedente}`);
    check('Σ mineros + sin minero = total: gramos Au', near(acum.au + huAu, T.costeo.gramos_au_venta, 0.05), `Σ=${acum.au.toFixed(4)} + sin minero ${huAu.toFixed(4)} total=${T.costeo.gramos_au_venta}`);
    check('Σ mineros + sin minero = total: gramos Ag', near(acum.ag + huAg, T.costeo.gramos_ag_venta, 0.5));
    check('Σ mineros + sin minero = total: concentrado t', near(acum.secas + huT, T.costeo.concentrado_t, 0.01));
    check('Σ mineros = total: Au comprado', near(acum.comprados, T.inf.conciliacion.gramos_au_comprados, 0.05), `Σ=${acum.comprados.toFixed(4)} total=${T.inf.conciliacion.gramos_au_comprados}`);
    if (primero) {
        check('filtrado: viajes ⊆ total', primero.total_viajes <= rep.total_viajes);
        check('filtrado: filtros.id_minero se refleja', primero.filtros.id_minero !== null);
        check('detallado filtrado: solo lotes con su parte', primero.detallados.every(d => d.parametros_reparto.parte_minero > 0));
    }

    console.log('\n===== DETALLADO DE MINERO =====');
    r = await req('GET', '/material/catalogo/mineros');
    const mineros = r.j?.data ?? [];
    if (mineros[0]) {
        r = await req('GET', `/material/reportes/minero/${mineros[0].id}`);
        check('detallado minero 200', r.status === 200 && Array.isArray(r.j?.data?.volquetas), `status=${r.status}`);
    }

    console.log('\n===== PESO FINAL (CRUD + SGS en el reporte) =====');
    const RUN = Date.now().toString().slice(-6);
    r = await req('POST', '/material/viajes', { numero_viaje: `ZZ_TEST_${RUN}`, fecha: '2026-01-01', comentarios: 'test reporte' });
    const idViaje = r.j?.id ?? r.j?.data?.id ?? r.j?.data;
    let idPeso;
    if (r.status === 403) {
        // /material solo se ESCRIBE con rol 3 (materiales) o super admin; el rol 1 (admin) solo lee.
        console.log('  ⚠️  OMITIDO: este usuario no puede escribir en /material (403).');
        console.log('      Corre con LOGIN_USER / LOGIN_PASS de un usuario rol 3 o del super admin para probar el CRUD de peso final.');
    } else try {
        check('crea viaje aislado', r.status < 300 && !!idViaje, `status=${r.status} id=${JSON.stringify(idViaje)}`);
        r = await req('POST', '/material/peso-final', { id_viaje: idViaje });
        check('sin fecha → 400', r.status === 400, `status=${r.status}`);
        r = await req('POST', '/material/peso-final', { id_viaje: 999999, fecha: '2026-01-02' });
        check('viaje inexistente → 4xx', r.status >= 400 && r.status < 500, `status=${r.status}`);
        r = await req('POST', '/material/peso-final', { id_viaje: idViaje, fecha: '2026-01-02', peso_neto: -1 });
        check('peso negativo → 400', r.status === 400, `status=${r.status}`);
        r = await req('POST', '/material/peso-final', { id_viaje: idViaje, fecha: '2026-01-02', peso_neto: 22.5, peso_seco: 21.9, tenor_inicial_sgs_au: 35.2, tenor_inicial_sgs_ag: 40.1 });
        idPeso = r.j?.data?.id;
        check('crea peso final 201', r.status === 201 && !!idPeso, `status=${r.status}`);
        r = await req('POST', '/material/peso-final', { id_viaje: idViaje, fecha: '2026-01-03' });
        check('segundo registro del mismo viaje → 409', r.status === 409, `status=${r.status}`);
        r = await req('PUT', `/material/peso-final/${idPeso}`, { peso_seco: 21.8 });
        check('PUT actualiza', r.status === 200 && near(r.j?.data?.peso_seco, 21.8, 0.0001));
        r = await req('GET', `/material/peso-final?id_viaje=${idViaje}`);
        check('GET filtra por viaje', r.status === 200 && r.j?.data?.length === 1);
        r = await req('GET', `/material/reportes/viaje/${idViaje}`);
        check('viaje vacío 200 con SGS', r.status === 200 && r.j?.data?.inf?.planta_vs_sgs?.sgs?.peso_seco === 21.8, `status=${r.status}`);
        r = await req('DELETE', `/material/peso-final/${idPeso}`);
        check('DELETE peso final', r.status === 200);
        idPeso = null;
    } finally {
        if (idPeso) await req('DELETE', `/material/peso-final/${idPeso}`);
        if (idViaje) {
            const d = await req('DELETE', `/material/viajes/${idViaje}`);
            check('limpia viaje aislado', d.status < 300, `status=${d.status}`);
        }
    }

    const fallos = results.filter(x => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach(f => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch(e => { console.error(e); process.exit(1); });
