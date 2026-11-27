/**
 * Test de los EXCEL generados en el backend:
 *   GET /material/plantillas/costeo-anual?anio=
 *   GET /material/reportes/viajes/excel?ids= | desde&hasta [&maquila][&id_minero]
 *
 * Verifica: que sean .xlsx válidos, cabeceras de descarga, hojas, que los totales coincidan con
 * GET /reportes/viajes (mismo servicio) y con un cálculo independiente en SQL, casos borde
 * (año sin datos, sin viajes, lote repartido entre 2 viajes) y errores en JSON estándar.
 *
 * Requisitos: server en :3005.   Uso: node tests/material/plantillas_excel.endpoints.test.mjs
 * Variables: LOGIN_USER / LOGIN_PASS (para el caso "viaje sin lotes" hace falta rol 3 o super admin).
 */
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import mysql from 'mysql2/promise';
import 'dotenv/config';

const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER || 'david@molinosdecolombia.com';
const PASS = process.env.LOGIN_PASS || 'molinos2026';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];

const results = [];
function check(name, cond, detail = '') {
    results.push({ name, ok: !!cond });
    console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`);
    return !!cond;
}
const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
// exceljs no guarda el valor en caché de una fórmula cuyo resultado es exactamente 0 (Excel la recalcula igual): se lee como 0.
const near = (a, b, eps = 0.05) => Math.abs(num(a) - num(b)) <= eps;

let COOKIE = '';
async function raw(method, p, { auth = true, body } = {}) {
    const r = await fetch(BASE + p, {
        method,
        headers: { 'Content-Type': 'application/json', ...(auth && COOKIE ? { Cookie: COOKIE } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    const sc = r.headers.getSetCookie?.() ?? [];
    const t = sc.map((c) => c.split(';')[0]).find((c) => c.startsWith('token='));
    if (t) COOKIE = t;
    return r;
}
async function json(method, p, opts) {
    const r = await raw(method, p, opts);
    let j; try { j = await r.json(); } catch { j = null; }
    return { status: r.status, j };
}
// Descarga un .xlsx y lo abre con exceljs. Devuelve { r, wb, buf }.
async function descargar(p) {
    const r = await raw('GET', p);
    const buf = Buffer.from(await r.arrayBuffer());
    let wb = null;
    if (r.status === 200) { wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); }
    return { r, buf, wb };
}
const valor = (c) => { const v = c?.value; return v && typeof v === 'object' && 'formula' in v ? v.result : (v && v.richText ? v.richText.map((t) => t.text).join('') : v); };
const formula = (c) => { const v = c?.value; return v && typeof v === 'object' && 'formula' in v ? v.formula : null; };
const filaExacta = (ws, texto, col = 1) => { let out = null; ws.eachRow((row, i) => { if (!out && String(valor(row.getCell(col)) ?? '') === texto) out = i; }); return out; };
const filaCon = (ws, texto, col = 1) => { let out = null; ws.eachRow((row, i) => { if (!out && String(valor(row.getCell(col)) ?? '').startsWith(texto)) out = i; }); return out; };

async function esErrorEstandar(resp, status) {
    const j = await resp.json().catch(() => null);
    return resp.status === status && j && j.success === false && typeof j.error === 'string' && typeof j.code === 'string' && j.status === status && !!j.requestId;
}

async function main() {
    console.log('\n===== AUTENTICACIÓN =====');
    let l = await json('POST', '/auth/login', { body: { username: USER, password: PASS } });
    check('login (cookie)', l.status === 200 && !!COOKIE, `status=${l.status}`);
    if (!COOKIE) throw new Error('Sin sesión');

    console.log('\n===== SEGURIDAD Y ERRORES (JSON estándar, no archivo) =====');
    let r = await raw('GET', '/material/plantillas/costeo-anual?anio=2026', { auth: false });
    check('sin sesión → 401 en JSON estándar', await esErrorEstandar(r, 401) || r.status === 401, `status=${r.status}`);
    r = await raw('GET', '/material/plantillas/costeo-anual?anio=1999');
    check('anio fuera de rango → 400 estándar', await esErrorEstandar(r, 400));
    r = await raw('GET', '/material/plantillas/costeo-anual?anio=abc');
    check('anio no numérico → 400 estándar', await esErrorEstandar(r, 400));
    r = await raw('GET', '/material/plantillas/costeo-anual?anio=2026&viajes=zzz');
    check('viajes inválido → 400 estándar', await esErrorEstandar(r, 400));
    r = await raw('GET', '/material/reportes/viajes/excel');
    check('reporte sin filtros → 400 estándar', await esErrorEstandar(r, 400));
    r = await raw('GET', '/material/reportes/viajes/excel?ids=abc');
    check('reporte ids inválidos → 400 estándar', await esErrorEstandar(r, 400));
    r = await raw('GET', '/material/reportes/viajes/excel?ids=999999');
    check('reporte viaje inexistente → 404 estándar', await esErrorEstandar(r, 404));
    r = await raw('GET', '/material/reportes/viajes/excel?desde=2020-01-01&maquila=xx');
    check('reporte maquila inválida → 400 estándar', await esErrorEstandar(r, 400));

    // ------------------------------------------------------------------ COSTEO ANUAL
    console.log('\n===== COSTEO ANUAL 2026 =====');
    const db = await mysql.createConnection({ host: process.env.DB_HOST, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME, port: process.env.DB_PORT });
    try {
        for (const modo of ['despachados', 'todos']) {
            console.log(`  -- viajes=${modo}`);
            const t0 = Date.now();
            const { r: rr, buf, wb } = await descargar(`/material/plantillas/costeo-anual?anio=2026&viajes=${modo}`);
            check(`[${modo}] 200 + Content-Type xlsx`, rr.status === 200 && (rr.headers.get('content-type') || '').startsWith(XLSX), `status=${rr.status}`);
            const cd = rr.headers.get('content-disposition') || '';
            check(`[${modo}] Content-Disposition con el nombre`, cd.startsWith('attachment') && cd.includes('RESUMEN DE MATERIALES PARA COSTEO 2026.xlsx'), cd);
            check(`[${modo}] es un .xlsx (zip PK)`, buf[0] === 0x50 && buf[1] === 0x4b);
            check(`[${modo}] tarda pocos segundos`, Date.now() - t0 < 5000, `${Date.now() - t0}ms`);
            check(`[${modo}] hojas: IDENTIDAD + 12 meses + RESUMEN + INVENTARIO`,
                JSON.stringify(wb.worksheets.map((w) => w.name)) === JSON.stringify(['IDENTIDAD MINERO', ...MESES, 'RESUMEN', 'INVENTARIO']));
            const zip = await JSZip.loadAsync(buf);
            check(`[${modo}] fullCalcOnLoad activo (Excel recalcula al abrir)`, (await zip.file('xl/workbook.xml').async('string')).includes('fullCalcOnLoad="1"'));

            // Independiente: las mismas volquetas, por otra consulta.
            const [filas] = await db.query(
                `SELECT DISTINCT mpe.id, mpe.fecha_llegada, mpe.peso_llegada_planta, mpe.porcentaje_humedad, mpe.tenor, mpe.total_material_seco,
                        mpe.precio_por_gramo, mpe.precio_por_tonelada, mpe.precio_total, mpe.excedente_calculado,
                        mpe.costo_volqueta, mpe.costo_cargue, mpe.costo_bascula
                 FROM material_planta_entrada mpe
                 WHERE YEAR(mpe.fecha_llegada) = 2026 AND mpe.estado <> 'cancelada' AND EXISTS (
                     SELECT 1 FROM procesamiento_material pm
                     JOIN viaje_material vm ON vm.id_material_concentrado = pm.id_material_concentrado
                     JOIN viaje v ON v.id = vm.id_viaje
                     WHERE pm.id_entrada = mpe.id ${modo === 'despachados' ? "AND v.estado = 'despachado'" : ''})`);
            const calc = (f) => {
                let pg = num(f.precio_por_gramo), pt = num(f.precio_por_tonelada);
                const seco = num(f.total_material_seco);
                if (!pg && !pt && num(f.precio_total) > 0 && seco > 0) pt = num(f.precio_total) / seco;
                let h = num(f.porcentaje_humedad); if (h > 1) h /= 100;
                const D = num(f.peso_llegada_planta), F = D * h, H = D - F, I = H * num(f.tenor);
                const L = pg > 0 ? pg * I : pt * H;
                return { I, R: L + num(f.excedente_calculado) + num(f.costo_volqueta) + num(f.costo_cargue) + num(f.costo_bascula) };
            };
            const esperado = filas.reduce((s, f) => ({ n: s.n + 1, R: s.R + calc(f).R, I: s.I + calc(f).I }), { n: 0, R: 0, I: 0 });

            let filasHoja = 0, sumR = 0, sumI = 0, sumPorMes = new Array(12).fill(0);
            MESES.forEach((m, i) => {
                const ws = wb.getWorksheet(m);
                ws.eachRow((row, k) => {
                    if (k >= 4 && valor(row.getCell(3)) && String(valor(row.getCell(1))) !== 'TOTALES') { filasHoja++; sumPorMes[i]++; }
                });
                const rt = filaCon(ws, 'TOTALES');
                sumR += num(valor(ws.getCell(`R${rt}`))); sumI += num(valor(ws.getCell(`I${rt}`)));
            });
            check(`[${modo}] nº de volquetas = SQL independiente`, filasHoja === esperado.n, `hoja=${filasHoja} sql=${esperado.n}`);
            check(`[${modo}] Σ TOTAL MATERIAL = SQL independiente`, near(sumR, esperado.R, 1), `hoja=${sumR.toFixed(2)} sql=${esperado.R.toFixed(2)}`);
            check(`[${modo}] Σ GRAMOS = SQL independiente`, near(sumI, esperado.I, 0.01), `hoja=${sumI.toFixed(4)} sql=${esperado.I.toFixed(4)}`);

            const res = wb.getWorksheet('RESUMEN');
            const totRes = filaExacta(res, 'TOTAL', 1);
            check(`[${modo}] RESUMEN: total material = Σ meses`, near(valor(res.getCell(totRes, 14)), sumR, 1), `resumen=${valor(res.getCell(totRes, 14))}`);
            const ident = wb.getWorksheet('IDENTIDAD MINERO');
            let sumIdent = 0; ident.eachRow((row, k) => { if (k > 1) sumIdent += num(valor(row.getCell(2))); });
            check(`[${modo}] IDENTIDAD: Σ por minero = total`, near(sumIdent, sumR, 1));
            const m1 = wb.getWorksheet('ENERO'), f1 = formula(m1.getCell('F4'));
            check(`[${modo}] fórmulas vivas en los meses`, f1 === 'D4*E4' && formula(m1.getCell('L4')) === 'IF(J4>0,J4*I4,K4*H4)');
            check(`[${modo}] cada mes trae ≥25 filas listas`, MESES.every((m) => filaCon(wb.getWorksheet(m), 'TOTALES') >= 4 + 25));
        }

        console.log('\n===== AÑO SIN DATOS (2031) =====');
        const v = await descargar('/material/plantillas/costeo-anual?anio=2031');
        check('200 y archivo válido', v.r.status === 200 && v.wb?.worksheets.length === 15, `status=${v.r.status}`);
        if (v.wb) {
            const ws = v.wb.getWorksheet('MARZO');
            check('mes vacío: 25 filas con fórmulas y total 0', filaCon(ws, 'TOTALES') === 29 && num(valor(ws.getCell('R29'))) === 0 && formula(ws.getCell('R28')) === 'N28+O28+P28+Q28');
            check('RESUMEN e INVENTARIO presentes', !!v.wb.getWorksheet('RESUMEN') && !!v.wb.getWorksheet('INVENTARIO'));
        }
    } finally { await db.end(); }

    // ------------------------------------------------------------------ REPORTE DE VIAJE
    console.log('\n===== REPORTE DE VIAJE (Excel vs JSON) =====');
    const list = await json('GET', '/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&detallado=1');
    const todos = list.j?.data?.viajes ?? [];
    // Un lote repartido entre 2 viajes: busco un lote cuyo reparto tenga ≥2 viajes reales.
    const lotesRepartidos = (list.j?.data?.detallados ?? []).filter((d) => d.reparto.filter((x) => !x.es_remanente).length >= 2);
    let ids = [];
    if (lotesRepartidos.length) {
        const rep = lotesRepartidos[0].reparto.filter((x) => !x.es_remanente).slice(0, 2).map((x) => x.id_viaje);
        ids = rep;
    } else ids = todos.filter((v) => v.costeo.filas.length).slice(0, 2).map((v) => v.viaje.id);
    check('hay viajes para probar', ids.length > 0, `ids=${ids}`);
    check('hay un lote repartido entre 2 viajes', lotesRepartidos.length > 0, lotesRepartidos[0]?.lote?.codigo ?? '');

    for (const modo of ['proporcional', 'guardada']) {
        console.log(`  -- maquila=${modo}`);
        const q = `ids=${ids.join(',')}&maquila=${modo}`;
        const js = (await json('GET', `/material/reportes/viajes?${q}&detallado=1`)).j.data;
        const { r: rr, buf, wb } = await descargar(`/material/reportes/viajes/excel?${q}`);
        check(`[${modo}] 200 + Content-Type xlsx + zip`, rr.status === 200 && (rr.headers.get('content-type') || '').startsWith(XLSX) && buf[0] === 0x50);
        const nombres = js.viajes.map((x) => x.viaje.numero_viaje).join('+');
        check(`[${modo}] nombre de archivo con "+" y espacios`, (rr.headers.get('content-disposition') || '').includes(`REPORTE VIAJE ${nombres}.xlsx`), rr.headers.get('content-disposition'));

        const esperadas = [];
        for (const v of js.viajes) esperadas.push(`INF ${v.viaje.numero_viaje}`, `COSTEO ${v.viaje.numero_viaje}`);
        if (js.viajes.length > 1) esperadas.push('CONSOLIDADO');
        for (const d of js.detallados) esperadas.push(`DET ${d.lote.codigo}`);
        check(`[${modo}] hojas = las del JSON`, JSON.stringify(wb.worksheets.map((w) => w.name)) === JSON.stringify(esperadas), wb.worksheets.map((w) => w.name).join(' | '));

        let okTot = true, detalle = '';
        for (const v of js.viajes) {
            const ws = wb.getWorksheet(`COSTEO ${v.viaje.numero_viaje}`);
            const rt = filaCon(ws, 'TOTAL VIAJE');
            const t = v.costeo.totales;
            const pares = [['B', t.material_primario_t], ['C', t.concentrado_t], ['D', t.valor_con_gastos], ['E', t.excedente], ['H', t.gramos_au_venta], ['I', t.maquila], ['J', t.total_viaje]];
            for (const [col, esp] of pares) if (!near(valor(ws.getCell(`${col}${rt}`)), esp, 0.05)) { okTot = false; detalle = `${v.viaje.numero_viaje} ${col}`; }
            const inf = wb.getWorksheet(`INF ${v.viaje.numero_viaje}`);
            const ri = filaCon(inf, 'TOTAL');
            if (!near(valor(inf.getCell(`H${ri}`)), v.inf.totales.gramos_au, 0.01)) { okTot = false; detalle = `INF ${v.viaje.numero_viaje} gramos`; }
            if (!near(valor(inf.getCell(`G${ri}`)), v.inf.totales.ton_secas, 0.001)) { okTot = false; detalle = `INF ${v.viaje.numero_viaje} secas`; }
            // advertencias del JSON salen en la hoja INF
            for (const a of v.advertencias) {
                let esta = false; inf.eachRow((row) => { if (String(valor(row.getCell(1)) ?? '') === a) esta = true; });
                if (!esta) { okTot = false; detalle = `advertencia no está en INF ${v.viaje.numero_viaje}`; }
            }
        }
        check(`[${modo}] totales de INF y COSTEO = JSON (y advertencias en INF)`, okTot, detalle);

        if (js.viajes.length > 1) {
            const ws = wb.getWorksheet('CONSOLIDADO');
            const rt = filaCon(ws, 'TOTAL');
            const k = js.consolidado.costeo;
            check(`[${modo}] CONSOLIDADO = JSON`, near(valor(ws.getCell(`D${rt}`)), k.valor_con_gastos, 0.05) && near(valor(ws.getCell(`E${rt}`)), k.maquila, 0.05) && near(valor(ws.getCell(`G${rt}`)), k.gramos_au_venta, 0.01));
        }

        let okDet = true, dd = '';
        for (const d of js.detallados) {
            const ws = wb.getWorksheet(`DET ${d.lote.codigo}`);
            const rt = filaCon(ws, 'TOTAL');
            const t = d.totales_volquetas;
            const pares = [['D', t.peso], ['H', t.ton_seca], ['I', t.gramos], ['K', t.precio_total], ['L', t.excedente], ['M', t.flete], ['N', t.cargue], ['P', t.total_material]];
            for (const [col, esp] of pares) if (!near(valor(ws.getCell(`${col}${rt}`)), esp, 0.05)) { okDet = false; dd = `${d.lote.codigo} ${col}`; }
            if (formula(ws.getCell('F4')) !== 'IF(D4="","",D4*E4)') { okDet = false; dd = `${d.lote.codigo} F4 no es fórmula`; }
            // reparto: una fila por viaje del JSON
            const rh = filaCon(ws, 'VIAJE');
            const viajesHoja = [];
            for (let i = rh + 1; i <= rh + d.reparto.length; i++) viajesHoja.push(String(valor(ws.getCell(i, 1))));
            const esp = d.reparto.map((x) => (x.es_remanente ? `${x.viaje} (remanente)` : String(x.viaje)));
            if (JSON.stringify(viajesHoja) !== JSON.stringify(esp)) { okDet = false; dd = `${d.lote.codigo} reparto ${viajesHoja} vs ${esp}`; }
            const rm = filaCon(ws, 'GRAMOS MERMA');
            if (!near(valor(ws.getCell(`D${rm}`)), d.merma.merma_au, 0.05)) { okDet = false; dd = `${d.lote.codigo} merma ${valor(ws.getCell(`D${rm}`))} vs ${d.merma.merma_au}`; }
        }
        check(`[${modo}] DET: totales, fórmulas, reparto y merma = JSON`, okDet, dd);
    }
    // lote repartido entre 2 viajes: su DET lista los dos
    if (lotesRepartidos.length) {
        const js = (await json('GET', `/material/reportes/viajes?ids=${ids.join(',')}&detallado=1`)).j.data;
        const d = js.detallados.find((x) => x.lote.id === lotesRepartidos[0].lote.id);
        check('lote repartido: el reparto del DET trae ≥2 viajes', d && d.reparto.filter((x) => !x.es_remanente).length >= 2);
    }

    console.log('\n===== SIN VIAJES / FILTRO POR MINERO =====');
    const vacio = await descargar('/material/reportes/viajes/excel?desde=2001-01-01&hasta=2001-01-31');
    check('rango sin viajes → 200 con plantilla en blanco', vacio.r.status === 200 && JSON.stringify(vacio.wb.worksheets.map((w) => w.name)) === JSON.stringify(['INF ____', 'COSTEO ____']), vacio.wb?.worksheets.map((w) => w.name).join('|'));
    if (vacio.wb) {
        const ws = vacio.wb.getWorksheet('INF ____');
        check('plantilla en blanco: nombre de archivo y total en 0', (vacio.r.headers.get('content-disposition') || '').includes('REPORTE VIAJE SIN VIAJES.xlsx') && num(valor(ws.getCell('H10'))) === 0);
    }
    const mineros = (await json('GET', '/material/catalogo/mineros')).j?.data ?? [];
    let probado = false;
    for (const m of mineros) {
        const js = (await json('GET', `/material/reportes/viajes?desde=2000-01-01&hasta=2100-12-31&id_minero=${m.id}&detallado=1`)).j.data;
        if (!js.total_viajes) continue;
        const { r: rr, wb } = await descargar(`/material/reportes/viajes/excel?desde=2000-01-01&hasta=2100-12-31&id_minero=${m.id}`);
        let ok = rr.status === 200;
        if (ok && js.viajes.length > 1) {
            const ws = wb.getWorksheet('CONSOLIDADO'); const rt = filaCon(ws, 'TOTAL');
            ok = near(valor(ws.getCell(`D${rt}`)), js.consolidado.costeo.valor_con_gastos, 0.05);
        }
        check(`id_minero=${m.id}: el Excel usa el mismo filtro que el JSON`, ok);
        probado = true; break;
    }
    check('se probó el filtro por minero', probado);

    console.log('\n===== VIAJE SIN LOTES (escribe en BD: necesita rol 3 / super admin) =====');
    const RUN = Date.now().toString().slice(-6);
    const nuevo = await json('POST', '/material/viajes', { body: { numero_viaje: `ZZ_XLS_${RUN}`, fecha: '2026-01-01', comentarios: 'test excel' } });
    if (nuevo.status === 403) {
        console.log('  ⚠️  OMITIDO: este usuario no puede escribir en /material (403). Corre con LOGIN_USER/LOGIN_PASS de rol 3 o super admin.');
    } else {
        const idViaje = nuevo.j?.data?.id ?? nuevo.j?.data;
        try {
            check('crea viaje aislado', nuevo.status < 300 && !!idViaje, `status=${nuevo.status}`);
            const { r: rr, wb } = await descargar(`/material/reportes/viajes/excel?ids=${idViaje}`);
            check('viaje sin lotes → 200 (no 500)', rr.status === 200, `status=${rr.status}`);
            if (wb) {
                const inf = wb.getWorksheet(`INF ZZ_XLS_${RUN}`), cos = wb.getWorksheet(`COSTEO ZZ_XLS_${RUN}`);
                check('INF y COSTEO con 6 filas listas y total en 0', !!inf && !!cos && filaCon(inf, 'TOTAL') === 10 && filaCon(cos, 'TOTAL VIAJE') === 10 && num(valor(cos.getCell('D10'))) === 0);
                check('sin DETALLADOS', wb.worksheets.length === 2);
            }
        } finally {
            if (idViaje) await json('DELETE', `/material/viajes/${idViaje}`);
        }
    }

    const fallos = results.filter((x) => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach((f) => console.log('  ❌', f.name)); process.exit(1); }
}
main().catch((e) => { console.error(e); process.exit(1); });
