import { Pool } from 'mysql2/promise';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IFinanzasRepository } from '../../ports/informes/repository_port/finanzas.repository.interface';
import { lim } from './informes.repository';

// Solo lectura, todo con placeholders. Los LIMIT/INTERVAL se validan como enteros y se escriben en el SQL.

// Métodos que mueven dinero de verdad (idénticos a flujo_caja.repository.ts). Los demás son compensaciones internas.
export const METODOS_CXP_CAJA = ['efectivo', 'consignacion', 'transferencia', 'nequi', 'otro'];
export const METODOS_CXC_CAJA = ['efectivo', 'transferencia', 'otro'];
export const marcas = (xs: any[]) => xs.map(() => '?').join(',');
export const CXP_ACTIVA = `cp.estado <> 'anulado' AND cp.deleted_at IS NULL`;
const CON_SALDO = `(cp.valor_total - cp.valor_pagado) > 0`;
// Una quincena se identifica por su fecha de inicio: día 1 (quincena 1) o día 16 (quincena 2).
export const PERIODO_NOMINA = `STR_TO_DATE(CONCAT(nl.anio, '-', LPAD(nl.mes, 2, '0'), '-', IF(nl.quincena = 1, '01', '16')), '%Y-%m-%d')`;
// Nombre del beneficiario de una CxP (el único de los 4 posibles que no es NULL).
export const BENEFICIARIO = `COALESCE(pr.alias, pr.nombre, TRIM(CONCAT(em.nombre, ' ', COALESCE(em.apellido, ''))), mo.alias, mo.nombre, dv.nombre)`;
export const JOIN_BENEFICIARIO = `LEFT JOIN proveedores pr ON pr.id = cp.id_proveedor LEFT JOIN empleados em ON em.id = cp.id_empleado
                           LEFT JOIN minero mo ON mo.id = cp.id_minero LEFT JOIN dueno_volqueta dv ON dv.id = cp.id_dueno_volqueta`;

export class FinanzasRepository implements IFinanzasRepository {
    constructor(private db: Pool) {}

    private async filas(sql: string, params: any[] = []): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(sql, params);
        return rows;
    }
    private async fila(sql: string, params: any[] = []): Promise<any> { return (await this.filas(sql, params))[0] ?? {}; }
    private rango(r: RangoFechas): any[] { return [r.desde, r.hasta]; }

    // ======================= PAGOS: FOTO DE HOY =======================

    cxpResumenHoy(): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total), 0) AS valor_total, COALESCE(SUM(cp.valor_pagado), 0) AS pagado,
                    COALESCE(SUM(cp.valor_total - cp.valor_pagado), 0) AS saldo,
                    COALESCE(SUM(CASE WHEN ${CON_SALDO} THEN 1 ELSE 0 END), 0) AS abiertas,
                    COALESCE(SUM(CASE WHEN ${CON_SALDO} AND cp.fecha_limite < CURDATE() THEN cp.valor_total - cp.valor_pagado END), 0) AS saldo_vencido,
                    COALESCE(SUM(CASE WHEN ${CON_SALDO} AND cp.fecha_limite < CURDATE() THEN 1 ELSE 0 END), 0) AS cuentas_vencidas,
                    COALESCE(SUM(CASE WHEN ${CON_SALDO} AND cp.fecha_limite BETWEEN CURDATE() AND DATE_ADD(CURDATE(), INTERVAL 30 DAY)
                                      THEN cp.valor_total - cp.valor_pagado END), 0) AS saldo_por_vencer_30d
             FROM cuentas_por_pagar cp WHERE ${CXP_ACTIVA}`);
    }

    saldoPorCategoria(): Promise<any[]> {
        return this.filas(
            `SELECT c.nombre AS categoria, c.color, COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total), 0) AS valor_total,
                    COALESCE(SUM(cp.valor_total - cp.valor_pagado), 0) AS saldo
             FROM cuentas_por_pagar cp JOIN categorias_cxp c ON c.id = cp.id_categoria
             WHERE ${CXP_ACTIVA} AND ${CON_SALDO} GROUP BY c.id, c.nombre, c.color ORDER BY saldo DESC`);
    }

    // Antigüedad por fecha límite. Sin fecha límite no se puede medir el vencimiento: va en su propio grupo.
    antiguedadSaldos(): Promise<any[]> {
        return this.filas(
            `SELECT rango, orden, COUNT(*) AS cuentas, COALESCE(SUM(saldo), 0) AS saldo FROM (
                SELECT (cp.valor_total - cp.valor_pagado) AS saldo,
                       CASE WHEN cp.fecha_limite IS NULL THEN 'Sin fecha límite'
                            WHEN cp.fecha_limite >= CURDATE() THEN 'Vigente'
                            WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 30 THEN 'Vencida 1 a 30 días'
                            WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 60 THEN 'Vencida 31 a 60 días'
                            WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 90 THEN 'Vencida 61 a 90 días'
                            ELSE 'Vencida más de 90 días' END AS rango,
                       CASE WHEN cp.fecha_limite IS NULL THEN 0 WHEN cp.fecha_limite >= CURDATE() THEN 1
                            WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 30 THEN 2 WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 60 THEN 3
                            WHEN DATEDIFF(CURDATE(), cp.fecha_limite) <= 90 THEN 4 ELSE 5 END AS orden
                FROM cuentas_por_pagar cp WHERE ${CXP_ACTIVA} AND ${CON_SALDO}
             ) t GROUP BY rango, orden ORDER BY orden`);
    }

    mayoresAcreedores(limite: number): Promise<any[]> {
        return this.filas(
            `SELECT ${BENEFICIARIO} AS tercero,
                    CASE WHEN cp.id_proveedor IS NOT NULL THEN 'proveedor' WHEN cp.id_empleado IS NOT NULL THEN 'empleado'
                         WHEN cp.id_minero IS NOT NULL THEN 'minero' WHEN cp.id_dueno_volqueta IS NOT NULL THEN 'dueño de volqueta' ELSE 'otro' END AS tipo,
                    COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total), 0) AS valor_total, COALESCE(SUM(cp.valor_total - cp.valor_pagado), 0) AS saldo
             FROM cuentas_por_pagar cp ${JOIN_BENEFICIARIO}
             WHERE ${CXP_ACTIVA} AND ${CON_SALDO}
             GROUP BY cp.id_proveedor, cp.id_empleado, cp.id_minero, cp.id_dueno_volqueta, tercero, tipo
             ORDER BY saldo DESC LIMIT ${lim(limite)}`);
    }

    proximosVencimientos(limite: number): Promise<any[]> {
        return this.filas(
            `SELECT cp.id, cp.concepto, c.nombre AS categoria, ${BENEFICIARIO} AS tercero, cp.fecha_limite,
                    (cp.valor_total - cp.valor_pagado) AS saldo, DATEDIFF(cp.fecha_limite, CURDATE()) AS dias_para_vencer
             FROM cuentas_por_pagar cp JOIN categorias_cxp c ON c.id = cp.id_categoria ${JOIN_BENEFICIARIO}
             WHERE ${CXP_ACTIVA} AND ${CON_SALDO} AND cp.fecha_limite IS NOT NULL
             ORDER BY cp.fecha_limite ASC, cp.id ASC LIMIT ${lim(limite)}`);
    }

    cxpSinFechaLimite(): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total - cp.valor_pagado), 0) AS saldo
             FROM cuentas_por_pagar cp WHERE ${CXP_ACTIVA} AND ${CON_SALDO} AND cp.fecha_limite IS NULL`);
    }

    cxcResumenHoy(): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS cuentas, COALESCE(SUM(x.valor_total), 0) AS valor_total, COALESCE(SUM(x.valor_cobrado), 0) AS cobrado,
                    COALESCE(SUM(x.valor_total - x.valor_cobrado), 0) AS saldo,
                    COALESCE(SUM(CASE WHEN x.valor_total > x.valor_cobrado AND x.fecha_limite < CURDATE() THEN x.valor_total - x.valor_cobrado END), 0) AS saldo_vencido
             FROM cuentas_por_cobrar x WHERE x.estado <> 'anulado'`);
    }

    prestamosFinancieros(): Promise<any[]> {
        return this.filas(
            `SELECT id, nombre_prestamo AS nombre, fecha_adquisicion, monto_principal, tasa_interes, saldo_pendiente
             FROM prestamos_financieros WHERE activo = 1 ORDER BY saldo_pendiente DESC`);
    }

    saldosAFavorHoy(): Promise<any> {
        return this.fila(`SELECT COUNT(*) AS registros, COALESCE(SUM(saldo_disponible), 0) AS saldo FROM saldo_a_favor WHERE estado IN ('disponible', 'parcial')`);
    }

    anticiposHoy(): Promise<any> {
        return this.fila(`SELECT COUNT(*) AS anticipos, COALESCE(SUM(saldo_disponible), 0) AS saldo FROM anticipos_terceros WHERE estado = 'disponible'`);
    }

    // ======================= PAGOS: EN EL RANGO =======================

    cxpCreadasEnRango(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total), 0) AS valor
             FROM cuentas_por_pagar cp WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ?`, this.rango(r));
    }

    abonosPorMetodo(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT a.metodo_pago AS metodo, COUNT(*) AS abonos, COALESCE(SUM(a.valor), 0) AS valor, COALESCE(SUM(a.id_cuenta_bancaria IS NULL), 0) AS sin_cuenta
             FROM abonos_cxp a
             WHERE a.fecha_abono BETWEEN ? AND ?   -- sin filtrar por estado de la cuenta: igual que el flujo de caja oficial (el dinero ya salió)
             GROUP BY a.metodo_pago ORDER BY valor DESC`, this.rango(r));
    }

    ingresosTesoreriaPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(fecha, '%Y-%m') AS mes, COALESCE(SUM(valor), 0) AS valor FROM ingresos_tesoreria
             WHERE fecha BETWEEN ? AND ? GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    cobrosCxcPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(fecha_cobro, '%Y-%m') AS mes, COALESCE(SUM(valor), 0) AS valor FROM abonos_cxc
             WHERE fecha_cobro BETWEEN ? AND ? AND metodo IN (${marcas(METODOS_CXC_CAJA)}) GROUP BY mes ORDER BY mes`, [...this.rango(r), ...METODOS_CXC_CAJA]);
    }

    gastosCxpPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(fecha_abono, '%Y-%m') AS mes, COALESCE(SUM(valor), 0) AS valor FROM abonos_cxp
             WHERE fecha_abono BETWEEN ? AND ? AND metodo_pago IN (${marcas(METODOS_CXP_CAJA)}) GROUP BY mes ORDER BY mes`, [...this.rango(r), ...METODOS_CXP_CAJA]);
    }

    flujoAcumuladoAntesDe(fecha: string): Promise<any> {
        return this.fila(
            `SELECT (SELECT COALESCE(SUM(valor), 0) FROM ingresos_tesoreria WHERE fecha < ?) AS ingresos_tesoreria,
                    (SELECT COALESCE(SUM(valor), 0) FROM abonos_cxc WHERE fecha_cobro < ? AND metodo IN (${marcas(METODOS_CXC_CAJA)})) AS cobros_cxc,
                    (SELECT COALESCE(SUM(valor), 0) FROM abonos_cxp WHERE fecha_abono < ? AND metodo_pago IN (${marcas(METODOS_CXP_CAJA)})) AS gastos_cxp`,
            [fecha, fecha, ...METODOS_CXC_CAJA, fecha, ...METODOS_CXP_CAJA]);
    }

    gastosPorCategoria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT c.nombre AS categoria, c.color, COUNT(*) AS abonos, COALESCE(SUM(a.valor), 0) AS total
             FROM abonos_cxp a JOIN cuentas_por_pagar cp ON cp.id = a.id_cuenta_pagar JOIN categorias_cxp c ON c.id = cp.id_categoria
             WHERE a.fecha_abono BETWEEN ? AND ? AND a.metodo_pago IN (${marcas(METODOS_CXP_CAJA)})
             GROUP BY c.id, c.nombre, c.color ORDER BY total DESC`, [...this.rango(r), ...METODOS_CXP_CAJA]);
    }

    ingresosPorCategoria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT ci.nombre AS categoria, COUNT(*) AS ingresos, COALESCE(SUM(i.valor), 0) AS total
             FROM ingresos_tesoreria i JOIN categorias_ingreso ci ON ci.id = i.id_categoria
             WHERE i.fecha BETWEEN ? AND ? GROUP BY ci.id, ci.nombre ORDER BY total DESC`, this.rango(r));
    }

    gastosPorCuentaBancaria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT COALESCE(cb.nombre, 'Sin cuenta registrada') AS cuenta, COUNT(*) AS abonos, COALESCE(SUM(a.valor), 0) AS total
             FROM abonos_cxp a LEFT JOIN cuentas_bancarias cb ON cb.id = a.id_cuenta_bancaria
             WHERE a.fecha_abono BETWEEN ? AND ? AND a.metodo_pago IN (${marcas(METODOS_CXP_CAJA)})
             GROUP BY cb.id, cb.nombre ORDER BY total DESC`, [...this.rango(r), ...METODOS_CXP_CAJA]);
    }

    // ======================= NÓMINA =======================

    nominaKpis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS liquidaciones, COUNT(DISTINCT nl.id_empleado) AS empleados,
                    COALESCE(SUM(nl.monto_bruto), 0) AS bruto, COALESCE(SUM(nl.total_recargo_dominical_festivo), 0) AS recargo_dominical_festivo,
                    COALESCE(SUM(nl.total_bonos), 0) AS bonos, COALESCE(SUM(nl.total_descuento_prestamo), 0) AS descuento_prestamo,
                    COALESCE(SUM(nl.total_aportes_seguridad_social), 0) AS seguridad_social, COALESCE(SUM(nl.otros_descuentos), 0) AS otros_descuentos,
                    COALESCE(SUM(nl.monto_neto), 0) AS neto,
                    COALESCE(SUM(nl.estado = 'confirmado'), 0) AS confirmadas, COALESCE(SUM(nl.estado = 'borrador'), 0) AS borradores,
                    COALESCE(SUM(nl.estado = 'confirmado' AND nl.id_cuenta_pagar IS NULL), 0) AS confirmadas_sin_cxp,
                    COALESCE(SUM(cp.valor_total), 0) AS cxp_valor, COALESCE(SUM(cp.valor_pagado), 0) AS cxp_pagado
             FROM nomina_liquidaciones nl
             LEFT JOIN cuentas_por_pagar cp ON cp.id = nl.id_cuenta_pagar AND cp.estado <> 'anulado' AND cp.deleted_at IS NULL
             WHERE ${PERIODO_NOMINA} BETWEEN ? AND ?`, this.rango(r));
    }

    nominaPorQuincena(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT nl.anio, nl.mes, nl.quincena, COUNT(*) AS liquidaciones, COALESCE(SUM(nl.monto_bruto), 0) AS bruto,
                    COALESCE(SUM(nl.total_bonos), 0) AS bonos,
                    COALESCE(SUM(nl.total_descuento_prestamo + nl.total_aportes_seguridad_social + nl.otros_descuentos), 0) AS descuentos,
                    COALESCE(SUM(nl.monto_neto), 0) AS neto
             FROM nomina_liquidaciones nl WHERE ${PERIODO_NOMINA} BETWEEN ? AND ?
             GROUP BY nl.anio, nl.mes, nl.quincena ORDER BY nl.anio, nl.mes, nl.quincena`, this.rango(r));
    }

    nominaPorTipoPago(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT nl.tipo_pago, COUNT(*) AS liquidaciones, COALESCE(SUM(nl.monto_bruto), 0) AS bruto, COALESCE(SUM(nl.monto_neto), 0) AS neto
             FROM nomina_liquidaciones nl WHERE ${PERIODO_NOMINA} BETWEEN ? AND ? GROUP BY nl.tipo_pago ORDER BY neto DESC`, this.rango(r));
    }

    nominaTopEmpleados(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT e.id AS id_empleado, TRIM(CONCAT(e.nombre, ' ', COALESCE(e.apellido, ''))) AS empleado, e.labor,
                    COUNT(*) AS liquidaciones, COALESCE(SUM(nl.monto_bruto), 0) AS bruto, COALESCE(SUM(nl.monto_neto), 0) AS neto
             FROM nomina_liquidaciones nl JOIN empleados e ON e.id = nl.id_empleado
             WHERE ${PERIODO_NOMINA} BETWEEN ? AND ? GROUP BY e.id, e.nombre, e.apellido, e.labor ORDER BY neto DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    async nominaBorradoresViejos(dias: number): Promise<number> {
        const d = Math.max(1, Math.trunc(Number(dias)) || 15);
        const f = await this.fila(`SELECT COUNT(*) AS n FROM nomina_liquidaciones nl WHERE nl.estado = 'borrador' AND nl.created_at < DATE_SUB(NOW(), INTERVAL ${d} DAY)`);
        return Number(f.n ?? 0);
    }

    turnosKpis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS turnos, COUNT(DISTINCT t.id_empleado) AS empleados, COALESCE(SUM(t.horas_trabajadas), 0) AS horas,
                    COALESCE(SUM(t.presente = 0), 0) AS ausencias, COALESCE(SUM(t.es_festivo = 1), 0) AS festivos
             FROM turnos t WHERE t.fecha BETWEEN ? AND ?`, this.rango(r));
    }

    turnosPorTipo(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT tt.nombre AS tipo_turno, tt.recargo_porcentaje, COUNT(*) AS turnos, COALESCE(SUM(t.horas_trabajadas), 0) AS horas,
                    COALESCE(SUM(t.presente = 0), 0) AS ausencias
             FROM turnos t JOIN tipos_turno tt ON tt.id = t.id_tipo_turno
             WHERE t.fecha BETWEEN ? AND ? GROUP BY tt.id, tt.nombre, tt.recargo_porcentaje ORDER BY turnos DESC`, this.rango(r));
    }

    turnosPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(t.fecha, '%Y-%m') AS mes, COUNT(*) AS turnos, COALESCE(SUM(t.horas_trabajadas), 0) AS horas,
                    COALESCE(SUM(t.presente = 0), 0) AS ausencias
             FROM turnos t WHERE t.fecha BETWEEN ? AND ? GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    bonosPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(b.fecha, '%Y-%m') AS mes, COUNT(*) AS bonos, COALESCE(SUM(b.valor), 0) AS valor
             FROM bonos_empleado b WHERE b.fecha BETWEEN ? AND ? GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    prestamosEmpleadosResumen(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT (SELECT COUNT(*) FROM prestamos_empleados p WHERE p.fecha BETWEEN ? AND ?) AS prestamos_rango,
                    (SELECT COALESCE(SUM(p.valor), 0) FROM prestamos_empleados p WHERE p.fecha BETWEEN ? AND ?) AS prestado_rango,
                    COALESCE(SUM(x.valor_total - x.valor_cobrado), 0) AS saldo_por_cobrar,
                    COUNT(DISTINCT x.id_empleado) AS empleados_con_saldo
             FROM cuentas_por_cobrar x JOIN categorias_cxc c ON c.id = x.id_categoria
             WHERE c.nombre = 'Préstamo empleado' AND x.estado <> 'anulado' AND x.valor_total > x.valor_cobrado`, [...this.rango(r), ...this.rango(r)]);
    }

    async totalEmpleados(): Promise<number> {
        const f = await this.fila(`SELECT COUNT(*) AS n FROM empleados`);
        return Number(f.n ?? 0);
    }
}
