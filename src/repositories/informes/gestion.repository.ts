import { Pool } from 'mysql2/promise';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IGestionRepository } from '../../ports/informes/repository_port/gestion.repository.interface';
import { lim } from './informes.repository';
import { CXP_ACTIVA, PERIODO_NOMINA, BENEFICIARIO, JOIN_BENEFICIARIO, METODOS_CXC_CAJA, marcas } from './finanzas.repository';

// Solo lectura, todo con placeholders. Los LIMIT se validan como enteros y se escriben en el SQL.
const CXC_BENEFICIARIO = `COALESCE(TRIM(CONCAT(em.nombre, ' ', COALESCE(em.apellido, ''))), mo.alias, mo.nombre, dv.nombre, pr.alias, pr.nombre)`;
const CXC_JOIN = `LEFT JOIN empleados em ON em.id = x.id_empleado LEFT JOIN minero mo ON mo.id = x.id_minero
                  LEFT JOIN dueno_volqueta dv ON dv.id = x.id_dueno_volqueta LEFT JOIN proveedores pr ON pr.id = x.id_proveedor`;

export class GestionRepository implements IGestionRepository {
    constructor(private db: Pool) {}

    private async filas(sql: string, params: any[] = []): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(sql, params);
        return rows;
    }
    private async fila(sql: string, params: any[] = []): Promise<any> { return (await this.filas(sql, params))[0] ?? {}; }
    private rango(r: RangoFechas): any[] { return [r.desde, r.hasta]; }

    // ======================= GASTOS =======================

    causadoPorCategoria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT c.id AS id_categoria, c.nombre AS categoria, c.color, COUNT(*) AS cuentas,
                    COALESCE(SUM(cp.valor_total), 0) AS causado, COALESCE(SUM(cp.valor_total - cp.valor_pagado), 0) AS saldo
             FROM cuentas_por_pagar cp JOIN categorias_cxp c ON c.id = cp.id_categoria
             WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ?
             GROUP BY c.id, c.nombre, c.color ORDER BY causado DESC`, this.rango(r));
    }

    causadoPorCategoriaMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(cp.fecha_creacion, '%Y-%m') AS mes, c.nombre AS categoria, COALESCE(SUM(cp.valor_total), 0) AS causado
             FROM cuentas_por_pagar cp JOIN categorias_cxp c ON c.id = cp.id_categoria
             WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ? GROUP BY mes, c.id, c.nombre ORDER BY mes`, this.rango(r));
    }

    topGastos(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT cp.id, cp.concepto, c.nombre AS categoria, ${BENEFICIARIO} AS tercero, cp.fecha_creacion AS fecha,
                    cp.valor_total, cp.valor_pagado, cp.estado
             FROM cuentas_por_pagar cp JOIN categorias_cxp c ON c.id = cp.id_categoria ${JOIN_BENEFICIARIO}
             WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ?
             ORDER BY cp.valor_total DESC, cp.id DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    topTercerosGasto(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT ${BENEFICIARIO} AS tercero,
                    CASE WHEN cp.id_proveedor IS NOT NULL THEN 'proveedor' WHEN cp.id_empleado IS NOT NULL THEN 'empleado'
                         WHEN cp.id_minero IS NOT NULL THEN 'minero' WHEN cp.id_dueno_volqueta IS NOT NULL THEN 'dueño de volqueta' ELSE 'otro' END AS tipo,
                    COUNT(*) AS cuentas, COALESCE(SUM(cp.valor_total), 0) AS causado
             FROM cuentas_por_pagar cp ${JOIN_BENEFICIARIO}
             WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ?
             GROUP BY cp.id_proveedor, cp.id_empleado, cp.id_minero, cp.id_dueno_volqueta, tercero, tipo
             ORDER BY causado DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    gastoDirectoPorTipo(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT t.nombre AS tipo, COUNT(*) AS gastos, COALESCE(SUM(g.monto), 0) AS total
             FROM gasto_operativo g JOIN tipos_gasto_operativo t ON t.id = g.id_tipo_gasto
             WHERE g.fecha BETWEEN ? AND ? GROUP BY t.id, t.nombre ORDER BY total DESC`, this.rango(r));
    }

    // ======================= INGRESOS =======================

    ingresosPorCategoriaMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(i.fecha, '%Y-%m') AS mes, ci.nombre AS categoria, COUNT(*) AS ingresos, COALESCE(SUM(i.valor), 0) AS total
             FROM ingresos_tesoreria i JOIN categorias_ingreso ci ON ci.id = i.id_categoria
             WHERE i.fecha BETWEEN ? AND ? GROUP BY mes, ci.id, ci.nombre ORDER BY mes`, this.rango(r));
    }

    ingresosPorCuentaBancaria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT COALESCE(cb.nombre, 'Sin cuenta registrada') AS cuenta, COUNT(*) AS ingresos, COALESCE(SUM(i.valor), 0) AS total
             FROM ingresos_tesoreria i LEFT JOIN cuentas_bancarias cb ON cb.id = i.id_cuenta_bancaria
             WHERE i.fecha BETWEEN ? AND ? GROUP BY cb.id, cb.nombre ORDER BY total DESC`, this.rango(r));
    }

    cobrosPorCategoria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT c.nombre AS categoria, COUNT(*) AS cobros, COALESCE(SUM(a.valor), 0) AS total
             FROM abonos_cxc a JOIN cuentas_por_cobrar x ON x.id = a.id_cxc JOIN categorias_cxc c ON c.id = x.id_categoria
             WHERE a.fecha_cobro BETWEEN ? AND ? AND a.metodo IN (${marcas(METODOS_CXC_CAJA)})
             GROUP BY c.id, c.nombre ORDER BY total DESC`, [...this.rango(r), ...METODOS_CXC_CAJA]);
    }

    cobrosPorMetodo(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT a.metodo, COUNT(*) AS cobros, COALESCE(SUM(a.valor), 0) AS valor
             FROM abonos_cxc a WHERE a.fecha_cobro BETWEEN ? AND ? GROUP BY a.metodo ORDER BY valor DESC`, this.rango(r));
    }

    cxcAntiguedad(): Promise<any[]> {
        return this.filas(
            `SELECT rango, orden, COUNT(*) AS cuentas, COALESCE(SUM(saldo), 0) AS saldo FROM (
                SELECT (x.valor_total - x.valor_cobrado) AS saldo,
                       CASE WHEN x.fecha_limite IS NULL THEN 'Sin fecha límite' WHEN x.fecha_limite >= CURDATE() THEN 'Vigente'
                            WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 30 THEN 'Vencida 1 a 30 días' WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 60 THEN 'Vencida 31 a 60 días'
                            WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 90 THEN 'Vencida 61 a 90 días' ELSE 'Vencida más de 90 días' END AS rango,
                       CASE WHEN x.fecha_limite IS NULL THEN 0 WHEN x.fecha_limite >= CURDATE() THEN 1 WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 30 THEN 2
                            WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 60 THEN 3 WHEN DATEDIFF(CURDATE(), x.fecha_limite) <= 90 THEN 4 ELSE 5 END AS orden
                FROM cuentas_por_cobrar x WHERE x.estado <> 'anulado' AND x.valor_total > x.valor_cobrado
             ) t GROUP BY rango, orden ORDER BY orden`);
    }

    cxcMayoresDeudores(limite: number): Promise<any[]> {
        return this.filas(
            `SELECT ${CXC_BENEFICIARIO} AS tercero,
                    CASE WHEN x.id_empleado IS NOT NULL THEN 'empleado' WHEN x.id_minero IS NOT NULL THEN 'minero'
                         WHEN x.id_dueno_volqueta IS NOT NULL THEN 'dueño de volqueta' WHEN x.id_proveedor IS NOT NULL THEN 'proveedor' ELSE 'otro' END AS tipo,
                    COUNT(*) AS cuentas, COALESCE(SUM(x.valor_total), 0) AS valor_total, COALESCE(SUM(x.valor_total - x.valor_cobrado), 0) AS saldo
             FROM cuentas_por_cobrar x ${CXC_JOIN}
             WHERE x.estado <> 'anulado' AND x.valor_total > x.valor_cobrado
             GROUP BY x.id_empleado, x.id_minero, x.id_dueno_volqueta, x.id_proveedor, tercero, tipo ORDER BY saldo DESC LIMIT ${lim(limite)}`);
    }

    // ======================= PRÉSTAMOS =======================

    movimientosPrestamoPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(m.fecha, '%Y-%m') AS mes, m.tipo, COUNT(*) AS movimientos, COALESCE(SUM(m.valor), 0) AS valor
             FROM movimientos_prestamo_financiero m WHERE m.fecha BETWEEN ? AND ? GROUP BY mes, m.tipo ORDER BY mes`, this.rango(r));
    }

    movimientosPrestamoHistorico(): Promise<any[]> {
        return this.filas(
            `SELECT m.id_prestamo_fin, COALESCE(SUM(CASE WHEN m.tipo = 'interes' THEN m.valor END), 0) AS intereses,
                    COALESCE(SUM(CASE WHEN m.tipo = 'abono' THEN m.valor END), 0) AS abonos, COUNT(*) AS movimientos, MAX(m.fecha) AS ultimo_movimiento
             FROM movimientos_prestamo_financiero m GROUP BY m.id_prestamo_fin`);
    }

    // Cada préstamo con la cuenta por cobrar que lo recupera (vía cuentas_por_cobrar_relacion). Sin cuenta por cobrar activa = sin seguimiento.
    prestamosEmpleadosDetalle(limite: number): Promise<any[]> {
        return this.filas(
            `SELECT p.id, p.id_empleado, TRIM(CONCAT(e.nombre, ' ', COALESCE(e.apellido, ''))) AS empleado, p.fecha, p.concepto, p.valor, p.cuotas,
                    (SELECT COUNT(*) FROM cuentas_por_cobrar_relacion r JOIN cuentas_por_cobrar x ON x.id = r.id_cxc AND x.estado <> 'anulado'
                      WHERE r.id_prestamo_emp = p.id) AS cxc_activas,
                    (SELECT COALESCE(SUM(x.valor_cobrado), 0) FROM cuentas_por_cobrar_relacion r JOIN cuentas_por_cobrar x ON x.id = r.id_cxc AND x.estado <> 'anulado'
                      WHERE r.id_prestamo_emp = p.id) AS cobrado,
                    (SELECT COALESCE(SUM(x.valor_total - x.valor_cobrado), 0) FROM cuentas_por_cobrar_relacion r JOIN cuentas_por_cobrar x ON x.id = r.id_cxc AND x.estado <> 'anulado'
                      WHERE r.id_prestamo_emp = p.id) AS saldo
             FROM prestamos_empleados p JOIN empleados e ON e.id = p.id_empleado ORDER BY p.fecha DESC, p.id DESC LIMIT ${lim(limite)}`);
    }

    prestamosEmpleadosPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(p.fecha, '%Y-%m') AS mes, COUNT(*) AS prestamos, COALESCE(SUM(p.valor), 0) AS valor
             FROM prestamos_empleados p WHERE p.fecha BETWEEN ? AND ? GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    descuentosNominaPrestamoPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(${PERIODO_NOMINA}, '%Y-%m') AS mes, COALESCE(SUM(nl.total_descuento_prestamo), 0) AS valor
             FROM nomina_liquidaciones nl WHERE ${PERIODO_NOMINA} BETWEEN ? AND ? GROUP BY DATE_FORMAT(${PERIODO_NOMINA}, '%Y-%m') ORDER BY mes`, this.rango(r));
    }

    // ======================= IMPUESTOS =======================

    impuestosAplicadosPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(ia.fecha, '%Y-%m') AS mes, i.nombre AS impuesto, COUNT(*) AS cobros,
                    COALESCE(SUM(ia.valor_base), 0) AS base, COALESCE(SUM(ia.valor_impuesto), 0) AS valor
             FROM impuestos_aplicados ia JOIN impuestos i ON i.id = ia.id_impuesto
             WHERE ia.fecha BETWEEN ? AND ? GROUP BY mes, i.id, i.nombre ORDER BY mes`, this.rango(r));
    }

    impuestosPorCuentaBancaria(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT cb.nombre AS cuenta, cb.exento_4x1000 AS exenta, COUNT(*) AS cobros, COALESCE(SUM(ia.valor_impuesto), 0) AS valor
             FROM impuestos_aplicados ia JOIN cuentas_bancarias cb ON cb.id = ia.id_cuenta_bancaria
             WHERE ia.fecha BETWEEN ? AND ? GROUP BY cb.id, cb.nombre, cb.exento_4x1000 ORDER BY valor DESC`, this.rango(r));
    }

    // Solo retenciones de cuentas por pagar vigentes: las de cuentas anuladas ya no se le deben a la DIAN.
    retencionesPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(ra.fecha, '%Y-%m') AS mes, ra.tipo, COALESCE(SUM(ra.valor_retenido), 0) AS valor
             FROM retenciones_aplicadas ra JOIN cuentas_por_pagar cp ON cp.id = ra.id_cuenta_pagar AND ${CXP_ACTIVA}
             WHERE ra.fecha BETWEEN ? AND ? GROUP BY mes, ra.tipo ORDER BY mes`, this.rango(r));
    }

    retencionesPorConcepto(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT cr.nombre AS concepto, ra.tipo, COUNT(*) AS retenciones, COALESCE(SUM(ra.valor_base), 0) AS base,
                    COALESCE(SUM(ra.valor_retenido), 0) AS retenido, COALESCE(SUM(ra.ajustado_manualmente), 0) AS ajustadas
             FROM retenciones_aplicadas ra JOIN conceptos_retencion cr ON cr.id = ra.id_concepto_retencion
             JOIN cuentas_por_pagar cp ON cp.id = ra.id_cuenta_pagar AND ${CXP_ACTIVA}
             WHERE ra.fecha BETWEEN ? AND ? GROUP BY cr.id, cr.nombre, ra.tipo ORDER BY retenido DESC`, this.rango(r));
    }

    ivaRegistrado(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT (SELECT COALESCE(SUM(cp.valor_iva), 0) FROM cuentas_por_pagar cp WHERE ${CXP_ACTIVA} AND cp.fecha_creacion BETWEEN ? AND ?) AS iva_compras,
                    (SELECT COALESCE(SUM(al.valor_iva), 0) FROM alquileres al WHERE al.deleted_at IS NULL AND al.fecha_inicio BETWEEN ? AND ?) AS iva_alquileres,
                    (SELECT u.valor FROM uvt_vigente u ORDER BY u.anio DESC LIMIT 1) AS uvt, (SELECT u.anio FROM uvt_vigente u ORDER BY u.anio DESC LIMIT 1) AS uvt_anio`,
            [...this.rango(r), ...this.rango(r)]);
    }
}
