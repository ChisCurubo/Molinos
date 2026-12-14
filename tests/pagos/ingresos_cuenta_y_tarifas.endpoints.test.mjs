/**
 * Ingresos de tesorería con cuenta bancaria + CRUD de Tarifas_Calculo.
 *  - POST /pagos/ingresos acepta id_cuenta_bancaria (opcional; si viene debe existir y estar activa)
 *  - el ingreso con cuenta suma al saldo de esa cuenta (v_saldo_cuentas)
 *  - PATCH /pagos/ingresos/:id ignora columnas fuera de la lista (p. ej. id_prestamo_fin)
 *  - /material/tarifa-calculo: listar, crear (validaciones + código único), editar (código inmutable), sin DELETE
 *
 * Uso:  node tests/pagos/ingresos_cuenta_y_tarifas.endpoints.test.mjs   (LOGIN_USER / LOGIN_PASS en .env)
 */
import mysql from 'mysql2/promise';
import 'dotenv/config';
import { enviar } from '../_comun.mjs';

const BASE = process.env.BASE_URL || 'http://localhost:3005/api/v1';
const USER = process.env.LOGIN_USER, PASS = process.env.LOGIN_PASS;
if (!USER || !PASS) { console.error('Define LOGIN_USER y LOGIN_PASS en el entorno (.env).'); process.exit(2); }

const near = (a, b, eps = 0.5) => Math.abs(Number(a) - Number(b)) <= eps;
const results = [];
const check = (name, cond, detail = '') => { results.push(!!cond); console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); return !!cond; };
let TOKEN = '';
const req = (m, p, b) => enviar(BASE, TOKEN, m, p, b);
const db = await mysql.createConnection({ host: process.env.DB_HOST, port: +process.env.DB_PORT, user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME });
const RUN = String(Date.now()).slice(-6);
let idCuenta, idTarifa; const idsIngreso = [];
const idDe = r => r.j?.data?.id ?? r.j?.id;

async function cleanup() {
    try {
        if (idsIngreso.length) await db.query(`DELETE FROM Ingresos_Tesoreria WHERE id IN (${idsIngreso.map(() => '?').join(',')})`, idsIngreso);
        if (idCuenta) await db.query('DELETE FROM Cuentas_Bancarias WHERE id = ?', [idCuenta]);
        await db.query("DELETE FROM Tarifas_Calculo WHERE codigo LIKE 'zz_test_%'");
    } catch (e) { console.log('  (cleanup warn):', e.message); }
}
const saldoCuenta = async () => Number((await db.execute('SELECT saldo FROM v_saldo_cuentas WHERE id_cuenta_bancaria = ?', [idCuenta]))[0][0]?.saldo ?? NaN);

try {
    console.log('\n===== AUTENTICACIÓN =====');
    let r = await req('POST', '/auth/login', { username: USER, password: PASS });
    TOKEN = r.j?.data?.token || '';
    check('login devuelve token', r.status === 200 && !!TOKEN, `status=${r.status}`);
    if (!TOKEN) throw new Error('Sin token');

    console.log('\n===== INGRESOS CON CUENTA BANCARIA =====');
    const [[cat]] = await db.query('SELECT id FROM Categorias_Ingreso ORDER BY id LIMIT 1');
    r = await req('POST', '/pagos/cuentas', { nombre: `ZZ_TEST_CUENTA_${RUN}`, banco: 'Test', propietario: 'Test', tipo_cuenta: 'ahorros' });
    idCuenta = idDe(r);
    check('crea cuenta bancaria de prueba', !!idCuenta, `id=${idCuenta} status=${r.status}`);
    const saldo0 = await saldoCuenta();

    r = await req('POST', '/pagos/ingresos', { id_categoria: cat.id, concepto: 'Test ingreso con cuenta', valor: 250000, fecha: '2026-06-01', id_cuenta_bancaria: idCuenta });
    const ing = r.j?.data; if (ing?.id) idsIngreso.push(ing.id);
    check('ingreso con cuenta → 201 y guarda id_cuenta_bancaria', r.status === 201 && Number(ing?.id_cuenta_bancaria) === Number(idCuenta), `status=${r.status} cuenta=${ing?.id_cuenta_bancaria}`);
    check('el saldo de la cuenta sube exactamente el valor del ingreso', near((await saldoCuenta()) - saldo0, 250000), `delta=${(await saldoCuenta()) - saldo0}`);

    r = await req('POST', '/pagos/ingresos', { id_categoria: cat.id, concepto: 'Test sin cuenta', valor: 1000, fecha: '2026-06-01' });
    if (r.j?.data?.id) idsIngreso.push(r.j.data.id);
    check('ingreso SIN cuenta sigue funcionando (201, cuenta null)', r.status === 201 && r.j?.data?.id_cuenta_bancaria == null, `status=${r.status}`);

    r = await req('POST', '/pagos/ingresos', { id_categoria: cat.id, concepto: 'Test cuenta inexistente', valor: 1000, id_cuenta_bancaria: 99999999 });
    check('cuenta inexistente → 409', r.status === 409, `status=${r.status}`);
    r = await req('POST', '/pagos/ingresos', { id_categoria: cat.id, concepto: 'Test cuenta inválida', valor: 1000, id_cuenta_bancaria: 'abc' });
    check('id_cuenta_bancaria no numérico → 400', r.status === 400, `status=${r.status}`);

    r = await req('PATCH', `/pagos/ingresos/${ing.id}`, { id_prestamo_fin: 1, valor: 300000 });
    const [[fila]] = await db.execute('SELECT id_prestamo_fin, valor FROM Ingresos_Tesoreria WHERE id = ?', [ing.id]);
    check('PATCH ignora id_prestamo_fin (columna fuera de la lista)', fila.id_prestamo_fin === null, `id_prestamo_fin=${fila.id_prestamo_fin}`);
    check('PATCH sí aplica campos permitidos (valor)', near(fila.valor, 300000), `valor=${fila.valor}`);
    r = await req('PATCH', `/pagos/ingresos/${ing.id}`, { valor: -5 });
    check('PATCH con valor negativo → 400', r.status === 400, `status=${r.status}`);

    await req('PATCH', `/pagos/cuentas/${idCuenta}`, { activa: false });
    r = await req('POST', '/pagos/ingresos', { id_categoria: cat.id, concepto: 'Test cuenta inactiva', valor: 1000, id_cuenta_bancaria: idCuenta });
    check('cuenta INACTIVA → 409', r.status === 409, `status=${r.status}`);

    console.log('\n===== TARIFAS DE CÁLCULO =====');
    r = await req('GET', '/material/tarifa-calculo');
    check('listar → 200 y arreglo', r.status === 200 && Array.isArray(r.j?.data), `status=${r.status} n=${r.j?.data?.length}`);

    r = await req('POST', '/material/tarifa-calculo', { codigo: 'Mala Tarifa!', valor: 1 });
    check('código con formato inválido → 400', r.status === 400, `status=${r.status}`);
    r = await req('POST', '/material/tarifa-calculo', { codigo: `zz_test_${RUN}`, valor: -1 });
    check('valor negativo → 400', r.status === 400, `status=${r.status}`);
    r = await req('POST', '/material/tarifa-calculo', { codigo: `zz_test_${RUN}`, valor: 15000, descripcion: 'Prueba' });
    idTarifa = idDe(r);
    check('crear tarifa válida → 201', r.status === 201 && !!idTarifa && near(r.j?.data?.valor, 15000), `status=${r.status} id=${idTarifa}`);
    r = await req('POST', '/material/tarifa-calculo', { codigo: `zz_test_${RUN}`, valor: 1 });
    check('código duplicado → 409', r.status === 409, `status=${r.status}`);

    r = await req('GET', `/material/tarifa-calculo/${idTarifa}`);
    check('obtener por id → 200', r.status === 200 && r.j?.data?.codigo === `zz_test_${RUN}`, `status=${r.status}`);
    r = await req('GET', '/material/tarifa-calculo/99999999');
    check('obtener inexistente → 404', r.status === 404, `status=${r.status}`);

    r = await req('PATCH', `/material/tarifa-calculo/${idTarifa}`, { valor: 16000, codigo: 'otro_codigo' });
    check('PATCH cambia el valor', r.status === 200 && near(r.j?.data?.valor, 16000), `status=${r.status} valor=${r.j?.data?.valor}`);
    check('PATCH NO cambia el código (inmutable)', r.j?.data?.codigo === `zz_test_${RUN}`, `codigo=${r.j?.data?.codigo}`);
    r = await req('PATCH', `/material/tarifa-calculo/${idTarifa}`, {});
    check('PATCH vacío → 400', r.status === 400, `status=${r.status}`);
    r = await req('PATCH', `/material/tarifa-calculo/${idTarifa}`, { valor: -3 });
    check('PATCH valor negativo → 400', r.status === 400, `status=${r.status}`);
    r = await req('PATCH', '/material/tarifa-calculo/99999999', { valor: 1 });
    check('PATCH inexistente → 404', r.status === 404, `status=${r.status}`);

    r = await req('DELETE', `/material/tarifa-calculo/${idTarifa}`);
    const [[sigue]] = await db.execute('SELECT COUNT(*) n FROM Tarifas_Calculo WHERE id = ?', [idTarifa]);
    check('DELETE no existe y la tarifa sigue ahí', r.status >= 400 && sigue.n === 1, `status=${r.status}`);
} catch (e) {
    console.log('\n💥 ERROR:', e.message); results.push(false);
} finally {
    await cleanup();
    await db.end();
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} checks OK`);
process.exit(ok === results.length ? 0 : 1);
