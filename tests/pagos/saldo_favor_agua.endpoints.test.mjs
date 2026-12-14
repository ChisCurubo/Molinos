/**
 * Consumo de ANTICIPO / saldo a favor en AGUA (mismo motor que flete: saldo_favor.repository.ts).
 * Dueño + vehículo aislados con 1 registro de agua; anticipo parcial → pago con metodo_pago='saldo_a_favor'
 * → historial del anticipo → eliminar el abono lo revierte.
 *
 * Uso:  node tests/pagos/saldo_favor_agua.endpoints.test.mjs   (LOGIN_USER / LOGIN_PASS en .env)
 */
import mysql from 'mysql2/promise';
import 'dotenv/config';
import { enviar } from '../_comun.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER, PASS = process.env.LOGIN_PASS;
if (!USER || !PASS) { console.error('Define LOGIN_USER y LOGIN_PASS en el entorno (.env).'); process.exit(2); }

const near = (a, b, eps = 1) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); return !!cond; };
let TOKEN = '';
const req = (m, p, b) => enviar(BASE, TOKEN, m, p, b);
const db = await mysql.createConnection({ host: process.env.DB_HOST, port: +process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const RUN = String(Date.now()).slice(-6);
let idDueno, idVehiculo, idAgua;

async function cleanup() {
    try {
        await db.query('SET FOREIGN_KEY_CHECKS=0');
        if (idDueno) {
            const [cx] = await db.query('SELECT id FROM Cuentas_Por_Pagar WHERE id_dueno_volqueta = ?', [idDueno]);
            const ids = cx.map(c => c.id);
            if (ids.length) {
                const inX = ids.map(() => '?').join(',');
                await db.query(`DELETE FROM Historial_Descuentos_Anticipos WHERE id_abono_cxp IN (SELECT id FROM Abonos_CxP WHERE id_cuenta_pagar IN (${inX}))`, ids);
                await db.query(`DELETE FROM Abonos_CxP WHERE id_cuenta_pagar IN (${inX})`, ids);
                await db.query(`DELETE FROM Cuentas_Por_Pagar_Relacion WHERE id_cuenta_pagar IN (${inX})`, ids);
                await db.query(`DELETE FROM Cuentas_Por_Pagar WHERE id IN (${inX})`, ids);
            }
            await db.query('DELETE FROM Saldo_A_Favor WHERE id_dueno_volqueta = ?', [idDueno]);
            const [an] = await db.query('SELECT id FROM Anticipos_Terceros WHERE id_dueno_volqueta = ?', [idDueno]);
            if (an.length) await db.query(`DELETE FROM Historial_Descuentos_Anticipos WHERE id_anticipo IN (${an.map(() => '?').join(',')})`, an.map(a => a.id));
            await db.query('DELETE FROM Anticipos_Terceros WHERE id_dueno_volqueta = ?', [idDueno]);
        }
        if (idAgua) { await db.query('DELETE FROM Combustible WHERE id_agua = ?', [idAgua]); await db.query('DELETE FROM agua_planta WHERE id = ?', [idAgua]); }
        if (idVehiculo) await db.query('DELETE FROM Volqueta_Vehiculo WHERE id = ?', [idVehiculo]);
        if (idDueno) await db.query('DELETE FROM Dueno_Volqueta WHERE id = ?', [idDueno]);
        await db.query('SET FOREIGN_KEY_CHECKS=1');
    } catch (e) { console.log('  (cleanup warn):', e.message); }
}
const anticipo = async id => (await db.execute('SELECT monto_usado, estado FROM Anticipos_Terceros WHERE id=?', [id]))[0][0];
const hist = async id => (await db.execute('SELECT COUNT(*) n, COALESCE(SUM(monto_descontado),0) s FROM Historial_Descuentos_Anticipos WHERE id_anticipo=?', [id]))[0][0];

try {
    let r = await req('POST', '/auth/login', { username: USER, password: PASS });
    TOKEN = r.j?.data?.token || '';
    check('login devuelve token', r.status === 200 && !!TOKEN, `status=${r.status}`);
    if (!TOKEN) throw new Error('Sin token');

    r = await req('POST', '/material/volqueta/dueno', { nombre: `ZZ_TEST_SAFAGUA_${RUN}`, titular: 'Test', cc: `97${RUN}1`, banco: 'Bancolombia', numero_cuenta: '000', alias: 'zzsafa', telefono: '3000000000', nequi: false });
    idDueno = r.j?.data?.id ?? r.j?.id;
    r = await req('POST', '/material/volqueta', { id_dueno_volqueta: idDueno, placa: `ZZW-${RUN}`, tipo_vehiculo: 'Cisterna', conductor: 'Test', conductor_cc: `97${RUN}2`, capacidad_ton: 20, activo: 1 });
    idVehiculo = (typeof r.j?.data === 'number') ? r.j.data : (r.j?.data?.id ?? r.j?.id);
    check('crea dueño y vehículo', !!idDueno && !!idVehiculo);

    r = await req('POST', '/material/agua', { id_vehiculo: idVehiculo, fecha: '2026-05-12', valor_viaje: 400000, cantidad_viajes: 2, acpm: 0 });
    idAgua = r.j?.data?.id ?? r.j?.id;
    const bruto = Number((await req('GET', `/material/agua/${idAgua}`)).j?.data?.valor_total);
    check('registro de agua con deuda', bruto > 0, `bruto=${bruto}`);

    r = await req('POST', `/pagos/agua/dueno/${idDueno}/abonos`, { metodo_pago: 'saldo_a_favor' });
    check('sin saldo a favor → 409', r.status === 409, `status=${r.status}`);

    const monto = Math.round(bruto * 0.6);
    r = await req('POST', '/pagos/anticipos', { tercero: 'dueno_volqueta', id: idDueno, monto, fecha: '2026-05-15', metodo_pago: 'transferencia', comprobante_url: 'x' });
    const idAnt = r.j?.data?.id ?? r.j?.data?.anticipo?.id;
    check('crea anticipo parcial (60% de la deuda)', r.status === 201 && !!idAnt, `status=${r.status}`);

    r = await req('POST', `/pagos/agua/dueno/${idDueno}/abonos`, { metodo_pago: 'saldo_a_favor', fecha_abono: '2026-05-20' });
    check('paga con el anticipo → 201 y aplica todo el crédito', r.status === 201 && near(r.j?.data?.aplicado_saldo_a_favor, monto), `status=${r.status} aplicado=${r.j?.data?.aplicado_saldo_a_favor} esperado=${monto}`);
    const [[reg]] = await db.execute('SELECT estado_pago FROM agua_planta WHERE id=?', [idAgua]);
    check('el registro de agua queda parcial', reg.estado_pago === 'parcial', `estado=${reg.estado_pago}`);
    let a = await anticipo(idAnt), h = await hist(idAnt);
    check('monto_usado = monto y anticipo agotado', near(a.monto_usado, monto) && a.estado === 'agotado', `usado=${a.monto_usado} estado=${a.estado}`);
    check('historial del anticipo con el descuento', h.n >= 1 && near(h.s, monto), `filas=${h.n} suma=${h.s}`);

    r = await req('DELETE', `/pagos/anticipos/${idAnt}`);
    check('anular anticipo usado → 409', r.status === 409, `status=${r.status}`);

    const abonos = (await db.execute(`SELECT a.id FROM Abonos_CxP a JOIN Cuentas_Por_Pagar c ON c.id=a.id_cuenta_pagar WHERE c.id_dueno_volqueta=? AND a.metodo_pago='saldo_a_favor'`, [idDueno]))[0];
    for (const ab of abonos) await req('DELETE', `/pagos/agua/abonos/${ab.id}`);
    a = await anticipo(idAnt); h = await hist(idAnt);
    check('eliminar el abono revierte: monto_usado 0, disponible, historial vacío', near(a.monto_usado, 0) && a.estado === 'disponible' && h.n === 0, `usado=${a.monto_usado} estado=${a.estado} filas=${h.n}`);
    const [[reg2]] = await db.execute('SELECT estado_pago FROM agua_planta WHERE id=?', [idAgua]);
    check('el registro de agua vuelve a pendiente', reg2.estado_pago === 'pendiente', `estado=${reg2.estado_pago}`);
} catch (e) {
    console.log('\n💥 ERROR:', e.message); results.push(false);
} finally {
    await cleanup();
    await db.end();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} checks OK`);
process.exit(ok === results.length ? 0 : 1);
