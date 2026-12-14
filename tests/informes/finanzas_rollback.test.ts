/**
 * Valida el SQL de los dashboards de PAGOS y NÓMINA con filas conocidas, SIN dejar nada en la BD:
 * abre una transacción, inserta datos aislados en el año 2099, ejecuta las clases REALES (FinanzasRepository + FinanzasService)
 * sobre esa misma conexión y hace ROLLBACK al final (aunque algo falle).
 * Hace falta porque hoy la BD no tiene ninguna liquidación de nómina.
 *
 * Requisitos: MySQL accesible con los datos de .env (no necesita el servidor en :3005).
 * Uso: npx ts-node --transpile-only tests/informes/finanzas_rollback.test.ts
 */
import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { FinanzasRepository } from '../../src/repositories/informes/finanzas.repository';
import { InformesRepository } from '../../src/repositories/informes/informes.repository';
import { FinanzasService } from '../../src/services/informes/finanzas.service';

const env: Record<string, string> = Object.fromEntries(
    fs.readFileSync(path.join(__dirname, '../../.env'), 'utf8').split(/\r?\n/).filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.split('=')[0], l.slice(l.indexOf('=') + 1)]));

const results: { name: string; ok: boolean }[] = [];
const check = (name: string, cond: boolean, detail = '') => { results.push({ name, ok: !!cond }); console.log(`  ${cond ? '✅' : '❌'} ${name} ${detail}`); };
const near = (a: any, b: any, eps = 0.01) => Math.abs(Number(a) - Number(b)) <= eps;

async function main() {
    const conn = await mysql.createConnection({ host: env.DB_HOST, port: +env.DB_PORT, user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME });
    await conn.beginTransaction();
    try {
        // Las clases reciben un "pool" que en realidad ejecuta sobre la transacción abierta.
        const pool: any = { execute: (sql: string, params?: any[]) => conn.execute(sql, params) };
        const svc = new FinanzasService(new FinanzasRepository(pool), new InformesRepository(pool));

        const [emps]: any = await conn.query('SELECT id FROM empleados ORDER BY id LIMIT 2');
        if (emps.length < 2) throw new Error('Se necesitan al menos 2 empleados en la BD');
        const [e1, e2] = [emps[0].id, emps[1].id];
        const [[cat]]: any = await conn.query('SELECT id FROM categorias_cxp ORDER BY id LIMIT 1');
        const [[catIng]]: any = await conn.query('SELECT id FROM categorias_ingreso ORDER BY id LIMIT 1');
        const [[catCxc]]: any = await conn.query('SELECT id FROM categorias_cxc ORDER BY id LIMIT 1');

        // ---- datos de prueba (año 2099) ----
        const [cxp]: any = await conn.query(
            `INSERT INTO cuentas_por_pagar (id_categoria, concepto, id_empleado, valor_total, valor_pagado, estado, fecha_creacion, fecha_limite)
             VALUES (?, 'ZZ_TEST dashboard', ?, 1000000, 400000, 'parcial', '2099-03-01', '2099-03-20')`, [cat.id, e1]);
        const liq = (emp: number, q: number, tipo: string, bruto: number, rec: number, bonos: number, pres: number, ss: number, otros: number, neto: number, estado: string, idCxp: number | null) =>
            conn.query(`INSERT INTO nomina_liquidaciones (id_empleado, anio, mes, quincena, tipo_pago, tarifa_aplicada, monto_bruto, total_recargo_dominical_festivo, total_bonos,
                        total_descuento_prestamo, aporte_salud, aporte_pension, total_aportes_seguridad_social, otros_descuentos, monto_neto, id_cuenta_pagar, estado)
                        VALUES (?, 2099, 3, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [emp, q, tipo, bruto, rec, bonos, pres, ss / 2, ss / 2, ss, otros, neto, idCxp, estado]);
        await liq(e1, 1, 'POR_DIAS', 1000000, 100000, 50000, 20000, 80000, 10000, 940000, 'confirmado', cxp.insertId);
        await liq(e2, 1, 'FIJO_MENSUAL', 500000, 0, 0, 0, 40000, 0, 460000, 'confirmado', null);
        await liq(e1, 2, 'POR_HORAS', 600000, 0, 0, 0, 48000, 0, 552000, 'borrador', null);
        await conn.query(`INSERT INTO ingresos_tesoreria (id_categoria, concepto, valor, fecha) VALUES (?, 'ZZ_TEST ingreso', 5000000, '2099-03-10')`, [catIng.id]);
        await conn.query(`INSERT INTO abonos_cxp (id_cuenta_pagar, fecha_abono, valor, metodo_pago) VALUES (?, '2099-03-12', 400000, 'transferencia')`, [cxp.insertId]);
        await conn.query(`INSERT INTO abonos_cxp (id_cuenta_pagar, fecha_abono, valor, metodo_pago) VALUES (?, '2099-03-13', 100000, 'descuento_nomina')`, [cxp.insertId]);
        const [cxc]: any = await conn.query(
            `INSERT INTO cuentas_por_cobrar (id_categoria, concepto, id_empleado, valor_total, valor_cobrado, estado, fecha_creacion) VALUES (?, 'ZZ_TEST cxc', ?, 200000, 50000, 'parcial', '2099-03-01')`, [catCxc.id, e2]);
        await conn.query(`INSERT INTO abonos_cxc (id_cxc, fecha_cobro, valor, metodo) VALUES (?, '2099-03-11', 50000, 'efectivo')`, [cxc.insertId]);
        await conn.query(`INSERT INTO abonos_cxc (id_cxc, fecha_cobro, valor, metodo) VALUES (?, '2099-03-14', 30000, 'descuento_nomina')`, [cxc.insertId]);

        // ---------------- NÓMINA ----------------
        console.log('\n===== NÓMINA: marzo 2099 (3 liquidaciones: 2 confirmadas, 1 borrador) =====');
        const nom = await svc.dashboardNomina({ desde: '2099-03-01', hasta: '2099-03-31' });
        const k = nom.kpis;
        check('liquidaciones = 3 y empleados = 2', k.liquidaciones === 3 && k.empleados_liquidados === 2, `${k.liquidaciones}/${k.empleados_liquidados}`);
        check('bruto = 2.100.000', k.bruto === 2100000, `${k.bruto}`);
        check('recargo dominical/festivo = 100.000', k.recargo_dominical_festivo === 100000);
        check('bonos = 50.000 y devengado = bruto + bonos', k.bonos === 50000 && k.devengado === 2150000);
        check('descuento de préstamo = 20.000; seguridad social = 168.000; otros = 10.000', k.descuento_prestamo === 20000 && k.seguridad_social === 168000 && k.otros_descuentos === 10000);
        check('descuentos = 198.000', k.descuentos === 198000);
        check('neto = 1.952.000', k.neto === 1952000, `${k.neto}`);
        check('neto = devengado − descuentos', near(k.neto, k.devengado - k.descuentos));
        check('2 confirmadas y 1 borrador', k.confirmadas === 2 && k.borradores === 1);
        check('CxP de nómina: valor 1.000.000, pagado ≥ 0, saldo = valor − pagado', k.cxp_nomina_valor === 1000000 && near(k.cxp_nomina_saldo, k.cxp_nomina_valor - k.cxp_nomina_pagado));
        check('neto promedio por liquidación', near(k.neto_promedio_por_liquidacion, 1952000 / 3, 0.01));
        const q = nom.series.por_quincena;
        check('2 quincenas en el rango (Q1 y Q2)', q.length === 2 && q[0].quincena === '2099-03-Q1' && q[1].quincena === '2099-03-Q2');
        check('Q1: 2 liquidaciones, bruto 1.500.000, bonos 50.000, descuentos 150.000, neto 1.400.000', q[0].liquidaciones === 2 && q[0].bruto === 1500000 && q[0].bonos === 50000 && q[0].descuentos === 150000 && q[0].neto === 1400000, JSON.stringify(q[0]));
        check('Q2: 1 liquidación, bruto 600.000, descuentos 48.000, neto 552.000', q[1].liquidaciones === 1 && q[1].bruto === 600000 && q[1].descuentos === 48000 && q[1].neto === 552000, JSON.stringify(q[1]));
        check('Σ quincenas = KPI (liquidaciones, bruto, neto)', q.reduce((s: number, x: any) => s + x.liquidaciones, 0) === k.liquidaciones && q.reduce((s: number, x: any) => s + x.bruto, 0) === k.bruto && q.reduce((s: number, x: any) => s + x.neto, 0) === k.neto);
        const tp = nom.distribuciones.por_tipo_pago;
        check('por tipo de pago: 3 tipos y Σ neto = KPI', tp.length === 3 && tp.reduce((s: number, x: any) => s + x.neto, 0) === k.neto);
        check('top empleados ordenado: primero el de mayor neto (1.492.000)', nom.top_empleados.length === 2 && nom.top_empleados[0].id_empleado === e1 && nom.top_empleados[0].neto === 1492000 && nom.top_empleados[1].neto === 460000);
        check('alerta: 1 confirmada sin CxP (crítica)', nom.alertas.some((a: any) => a.codigo === 'CONFIRMADAS_SIN_CXP' && a.cantidad === 1 && a.nivel === 'critico'));
        check('alerta: liquidaciones en borrador', nom.alertas.some((a: any) => a.codigo === 'LIQUIDACIONES_EN_BORRADOR' && a.cantidad === 1));
        check('composición del neto suma el neto', near(nom.distribuciones.composicion_neto.filter((c: any) => c.concepto !== 'Neto').reduce((s: number, c: any) => s + c.valor, 0), k.neto));

        // La quincena se identifica por su día de inicio: con desde = día 2 la Q1 (día 1) queda fuera.
        const sinQ1 = await svc.dashboardNomina({ desde: '2099-03-02', hasta: '2099-03-31' });
        check('borde: desde el día 2 solo entra la Q2', sinQ1.kpis.liquidaciones === 1 && sinQ1.series.por_quincena.length === 1 && sinQ1.kpis.neto === 552000);
        const vacio = await svc.dashboardNomina({ desde: '2099-04-01', hasta: '2099-04-30' });
        check('rango sin liquidaciones → ceros y null', vacio.kpis.liquidaciones === 0 && vacio.kpis.neto === 0 && vacio.kpis.pct_nomina_pagada === null && vacio.kpis.neto_promedio_por_liquidacion === null);

        // ---------------- PAGOS ----------------
        console.log('\n===== PAGOS: marzo 2099 (dinero real vs compensaciones) =====');
        const pag = await svc.dashboardPagos({ desde: '2099-03-01', hasta: '2099-03-31' });
        const p = pag.kpis;
        check('ingresos = tesorería 5.000.000 + cobro CxC en efectivo 50.000', p.ingresos === 5050000, `${p.ingresos}`);
        check('el descuento_nomina de CxC NO cuenta como ingreso', p.ingresos === 5050000);
        check('gastos = abono por transferencia 400.000 (el descuento_nomina de CxP NO cuenta)', p.gastos === 400000, `${p.gastos}`);
        check('compensaciones internas = 100.000', p.compensaciones_internas === 100000, `${p.compensaciones_internas}`);
        check('saldo del rango = 4.650.000', p.saldo_rango === 4650000);
        check('saldo final = saldo inicial + saldo del rango', near(p.saldo_final, p.saldo_inicial + p.saldo_rango));
        const f = pag.series.flujo_por_mes;
        check('flujo: un solo mes con movimiento y acumulado = saldo final', f.length === 1 && f[0].mes === '2099-03' && near(f[0].saldo_acumulado, p.saldo_final));
        check('gastos por categoría suman los gastos', near(pag.gastos_por_categoria.reduce((s: number, c: any) => s + c.total, 0), p.gastos));
        check('ingresos por categoría suman solo tesorería (5.000.000)', pag.ingresos_por_categoria.reduce((s: number, c: any) => s + c.total, 0) === 5000000);
        check('métodos: transferencia es dinero real y descuento_nomina no', pag.pagos_por_metodo.find((m: any) => m.metodo === 'transferencia')?.dinero_real === true && pag.pagos_por_metodo.find((m: any) => m.metodo === 'descuento_nomina')?.dinero_real === false);
        check('gastos por cuenta bancaria suman los gastos y marcan "sin cuenta registrada"', near(pag.gastos_por_cuenta_bancaria.reduce((s: number, c: any) => s + c.total, 0), p.gastos) && pag.gastos_por_cuenta_bancaria.some((c: any) => c.cuenta === 'Sin cuenta registrada'));
        check('alerta: abonos sin cuenta bancaria', pag.alertas.some((a: any) => a.codigo === 'ABONOS_SIN_CUENTA_BANCARIA'));
        check('la CxP de prueba (límite 2099-03-20) aparece en próximos vencimientos y NO está vencida', pag.proximos_vencimientos.some((v: any) => v.concepto === 'ZZ_TEST dashboard' && v.vencida === false));
        check('antigüedad: Σ saldo = saldo de CxP abiertas', near(pag.antiguedad_saldos.reduce((s: number, a: any) => s + a.saldo, 0), p.cxp_saldo));
        check('saldo por categoría: Σ = saldo de CxP abiertas', near(pag.saldo_por_categoria.reduce((s: number, c: any) => s + c.saldo, 0), p.cxp_saldo));
        check('cxp valor − pagado = saldo', near(p.cxp_valor_total - p.cxp_pagado, p.cxp_saldo, 0.05));
        check('mayores acreedores ordenados por saldo desc', pag.mayores_acreedores.every((a: any, i: number, arr: any[]) => i === 0 || arr[i - 1].saldo >= a.saldo));
        check('cuentas por cobrar: saldo incluye los 150.000 pendientes de la CxC de prueba', p.cxc_saldo >= 150000 && p.cxc_cuentas >= 1);
    } finally {
        await conn.rollback();
        const [[v]]: any = await conn.query(`SELECT (SELECT COUNT(*) FROM nomina_liquidaciones WHERE anio = 2099) AS liq, (SELECT COUNT(*) FROM cuentas_por_pagar WHERE concepto LIKE 'ZZ_TEST%') AS cxp,
            (SELECT COUNT(*) FROM ingresos_tesoreria WHERE concepto LIKE 'ZZ_TEST%') AS ing`);
        check('ROLLBACK: no quedó ningún dato de prueba en la BD', Number(v.liq) === 0 && Number(v.cxp) === 0 && Number(v.ing) === 0, JSON.stringify(v));
        await conn.end();
    }
    const fallos = results.filter(x => !x.ok);
    console.log(`\n===== RESULTADO: ${results.length - fallos.length}/${results.length} =====`);
    if (fallos.length) { fallos.forEach(x => console.log('  ❌', x.name)); process.exit(1); }
}
main().catch(e => { console.error('ERROR:', e.message); process.exit(1); });
