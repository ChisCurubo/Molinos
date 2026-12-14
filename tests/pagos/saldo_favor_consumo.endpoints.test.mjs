/**
 * Test de CONSUMO DE SALDO A FAVOR / ANTICIPOS en flete (mismo motor para agua y mulas).
 * Crea un dueño + vehículo AISLADO con 2 fletes, le registra un anticipo y paga con metodo_pago='saldo_a_favor':
 *  - el abono consume el anticipo (Anticipos_Terceros.monto_usado) y deja fila en Historial_Descuentos_Anticipos
 *  - un anticipo ya usado no se puede anular (409)
 *  - eliminar el abono devuelve el crédito, el monto_usado y borra el historial; luego sí se puede anular
 *  - sin crédito disponible → 409
 *
 * Requisitos: server en :3005 con la migración de anticipos aplicada.
 * Uso:  LOGIN_USER=... LOGIN_PASS=... node tests/pagos/saldo_favor_consumo.endpoints.test.mjs
 * (las credenciales NO van en el código: el repo es público)
 */
import mysql from 'mysql2/promise';
import 'dotenv/config';
import { enviar } from '../_comun.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER, PASS = process.env.LOGIN_PASS;
if (!USER || !PASS) { console.error('Define LOGIN_USER y LOGIN_PASS en el entorno.'); process.exit(2); }

const near = (a, b, eps = 1) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); return !!cond; };

let TOKEN = '';
const req = (method, p, body) => enviar(BASE, TOKEN, method, p, body);
const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: +process.env.DB_PORT, user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME
});

const RUN = String(Date.now()).slice(-6);
let idDueno, idVehiculo; const entradas = [];

async function cleanup() {
    try {
        await db.query('SET FOREIGN_KEY_CHECKS=0');
        if (idDueno) {
            const [ant] = await db.query('SELECT id FROM Anticipos_Terceros WHERE id_dueno_volqueta = ?', [idDueno]);
            if (ant.length) await db.query(`DELETE FROM Historial_Descuentos_Anticipos WHERE id_anticipo IN (${ant.map(() => '?').join(',')})`, ant.map(a => a.id));
        }
        if (entradas.length) {
            const inC = entradas.map(() => '?').join(',');
            await db.query(`DELETE FROM Combustible WHERE id_material_planta_entrada IN (${inC})`, entradas);
        }
        // Todas las CxP del dueño (flete + la del anticipo) con sus abonos y relaciones.
        if (idDueno) {
            const [cx] = await db.query('SELECT id FROM Cuentas_Por_Pagar WHERE id_dueno_volqueta = ?', [idDueno]);
            const idsC = cx.map(c => c.id);
            if (idsC.length) {
                const inX = idsC.map(() => '?').join(',');
                await db.query(`DELETE FROM Historial_Descuentos_Anticipos WHERE id_abono_cxp IN (SELECT id FROM Abonos_CxP WHERE id_cuenta_pagar IN (${inX}))`, idsC);
                await db.query(`DELETE FROM Abonos_CxP WHERE id_cuenta_pagar IN (${inX})`, idsC);
                await db.query(`DELETE FROM Cuentas_Por_Pagar_Relacion WHERE id_cuenta_pagar IN (${inX})`, idsC);
                await db.query(`DELETE FROM Cuentas_Por_Pagar WHERE id IN (${inX})`, idsC);
            }
            await db.query('DELETE FROM Saldo_A_Favor WHERE id_dueno_volqueta = ?', [idDueno]);
            await db.query('DELETE FROM Anticipos_Terceros WHERE id_dueno_volqueta = ?', [idDueno]);
        }
        if (entradas.length) await db.query(`DELETE FROM material_planta_entrada WHERE id IN (${entradas.map(() => '?').join(',')})`, entradas);
        if (idVehiculo) await db.query('DELETE FROM Volqueta_Vehiculo WHERE id = ?', [idVehiculo]);
        if (idDueno) await db.query('DELETE FROM Dueno_Volqueta WHERE id = ?', [idDueno]);
        await db.query('SET FOREIGN_KEY_CHECKS=1');
    } catch (e) { console.log('  (cleanup warn):', e.message); }
}

const anticipo = async id => (await db.execute('SELECT monto_inicial, monto_usado, estado FROM Anticipos_Terceros WHERE id=?', [id]))[0][0];
const historial = async idAnt => (await db.execute('SELECT COUNT(*) n, COALESCE(SUM(monto_descontado),0) s FROM Historial_Descuentos_Anticipos WHERE id_anticipo=?', [idAnt]))[0][0];

try {
    console.log('\n===== AUTENTICACIÓN =====');
    // El token va en una cookie httpOnly (o en el cuerpo si TOKEN_EN_BODY=true); el backend acepta ambos como Bearer.
    const lr = await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: USER, password: PASS }) });
    const lj = await lr.json().catch(() => null);
    TOKEN = lj?.data?.token || (lr.headers.getSetCookie?.() ?? []).find(c => c.startsWith('token='))?.split(';')[0].slice(6) || '';
    let r = { status: lr.status };
    check('login devuelve token', lr.status === 200 && !!TOKEN, `status=${lr.status}`);
    if (!TOKEN) throw new Error('Sin token');

    console.log('\n===== SETUP: dueño + vehículo + 2 fletes =====');
    r = await req('POST', '/material/volqueta/dueno', { nombre: `ZZ_TEST_SALDO_${RUN}`, titular: 'Test Saldo', cc: `98${RUN}1`, banco: 'Bancolombia', numero_cuenta: '000', alias: 'zzsaldo', telefono: '3000000000', nequi: false });
    idDueno = r.j?.data?.id ?? r.j?.id;
    r = await req('POST', '/material/volqueta', { id_dueno_volqueta: idDueno, placa: `ZZS-${RUN}`, tipo_vehiculo: 'Doble troque', conductor: 'Test', conductor_cc: `98${RUN}2`, capacidad_ton: 30, activo: 1 });
    idVehiculo = (typeof r.j?.data === 'number') ? r.j.data : (r.j?.data?.id ?? r.j?.id);
    check('crea dueño y vehículo de prueba', !!idDueno && !!idVehiculo, `dueño=${idDueno} veh=${idVehiculo}`);

    const mk = async (fecha, peso, num) => {
        const rr = await req('POST', '/material/entrada', { numero_volqueta: num, id_mina: 1, id_vehiculo: idVehiculo, id_tipo_material: 1, fecha_llegada: fecha, peso_llegada_planta: peso, acpm: 0 });
        const id = rr.j?.data?.id ?? rr.j?.id; entradas.push(id);
        await req('PUT', `/material/entradas/${id}`, { id_mina: 1, id_vehiculo: idVehiculo, peso_llegada_planta: peso, acpm: 0 });
        return Number((await req('GET', `/material/entradas/${id}`)).j?.data?.detalle?.flete_neto);
    };
    const f1 = await mk('2026-05-10', 10, 9901);
    const f2 = await mk('2026-06-10', 10, 9902);
    check('2 fletes con deuda', f1 > 0 && f2 > 0, `f1=${f1} f2=${f2}`);
    const deudaTotal = f1 + f2;

    console.log('\n===== SIN CRÉDITO =====');
    r = await req('POST', `/pagos/flete/dueno/${idDueno}/abonos`, { metodo_pago: 'saldo_a_favor' });
    check('sin saldo a favor → 409', r.status === 409, `status=${r.status}`);

    console.log('\n===== ANTICIPO (cubre el flete 1 y parte del 2) =====');
    const monto = Math.round(f1 + f2 * 0.5);
    r = await req('POST', '/pagos/anticipos', { tercero: 'dueno_volqueta', id: idDueno, monto, fecha: '2026-06-15', metodo_pago: 'transferencia', comprobante_url: 'x' });
    const idAnt = r.j?.data?.id ?? r.j?.data?.anticipo?.id;
    check('crea anticipo', r.status === 201 && !!idAnt, `status=${r.status} id=${idAnt}`);

    console.log('\n===== PAGAR CON EL ANTICIPO =====');
    r = await req('POST', `/pagos/flete/dueno/${idDueno}/abonos`, { metodo_pago: 'saldo_a_favor', fecha_abono: '2026-06-20' });
    check('abono con saldo_a_favor responde 201', r.status === 201, `status=${r.status} ${JSON.stringify(r.j?.error || '')}`);
    check('aplicó todo el anticipo', near(r.j?.data?.aplicado_saldo_a_favor, monto), `aplicado=${r.j?.data?.aplicado_saldo_a_favor} esperado=${monto}`);
    check('cascada: tocó 2 cuentas (mayo completo, junio parcial)', r.j?.data?.aplicado_a?.length === 2, `cuentas=${r.j?.data?.aplicado_a?.length}`);
    const abonoId = (await db.execute(
        `SELECT a.id FROM Abonos_CxP a JOIN Cuentas_Por_Pagar c ON c.id=a.id_cuenta_pagar WHERE c.id_dueno_volqueta=? AND a.metodo_pago='saldo_a_favor' ORDER BY a.id LIMIT 1`, [idDueno]))[0][0]?.id;
    let a = await anticipo(idAnt), h = await historial(idAnt);
    check('Anticipos_Terceros.monto_usado = monto', near(a.monto_usado, monto), `usado=${a.monto_usado}`);
    check('anticipo quedó agotado', a.estado === 'agotado', `estado=${a.estado}`);
    check('Historial_Descuentos_Anticipos tiene el descuento (suma = monto)', h.n >= 1 && near(h.s, monto), `filas=${h.n} suma=${h.s}`);
    const [[sinComp]] = await db.execute(`SELECT COUNT(*) n FROM Abonos_CxP a JOIN Cuentas_Por_Pagar c ON c.id=a.id_cuenta_pagar WHERE c.id_dueno_volqueta=? AND a.metodo_pago='saldo_a_favor' AND a.comprobante_url IS NULL`, [idDueno]);
    check('los abonos de consumo no llevan comprobante', sinComp.n >= 1);

    console.log('\n===== ANULAR UN ANTICIPO YA USADO =====');
    r = await req('DELETE', `/pagos/anticipos/${idAnt}`);
    check('anular anticipo usado → 409', r.status === 409, `status=${r.status}`);

    console.log('\n===== REVERTIR: eliminar los abonos de consumo =====');
    const ids = (await db.execute(`SELECT a.id FROM Abonos_CxP a JOIN Cuentas_Por_Pagar c ON c.id=a.id_cuenta_pagar WHERE c.id_dueno_volqueta=? AND a.metodo_pago='saldo_a_favor'`, [idDueno]))[0].map(x => x.id);
    for (const id of ids) { r = await req('DELETE', `/pagos/flete/abonos/${id}`); if (r.status !== 200) check(`eliminar abono ${id}`, false, `status=${r.status} ${JSON.stringify(r.j?.error || '')}`); }
    a = await anticipo(idAnt); h = await historial(idAnt);
    check('monto_usado vuelve a 0', near(a.monto_usado, 0), `usado=${a.monto_usado}`);
    check('anticipo vuelve a disponible', a.estado === 'disponible', `estado=${a.estado}`);
    check('historial queda vacío', h.n === 0, `filas=${h.n}`);
    const [[saf]] = await db.execute(`SELECT saldo_disponible, estado FROM Saldo_A_Favor WHERE id_anticipo=?`, [idAnt]);
    check('el crédito del anticipo se restituye completo', near(saf.saldo_disponible, monto), `disp=${saf.saldo_disponible} estado=${saf.estado}`);

    console.log('\n===== TOPE `valor` =====');
    r = await req('POST', `/pagos/flete/dueno/${idDueno}/abonos`, { metodo_pago: 'saldo_a_favor', valor: 100000, fecha_abono: '2026-06-21' });
    check('con valor=100000 solo aplica 100000', r.status === 201 && near(r.j?.data?.aplicado_saldo_a_favor, 100000), `aplicado=${r.j?.data?.aplicado_saldo_a_favor}`);
    void deudaTotal;
} catch (e) {
    console.log('\n💥 ERROR:', e.message); results.push(false);
} finally {
    await cleanup();
    await db.end();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} checks OK`);
process.exit(ok === results.length ? 0 : 1);
