import { Pool } from 'mysql2/promise';
import { IInformesRepository, RangoFechas, ConceptoPago } from '../../ports/informes/repository_port/informes.repository.interface';

// Solo lectura. Todo con placeholders; los LIMIT se validan como enteros y se escriben en el SQL
// (mysql2 con execute() falla con LIMIT ?).
export const ENTRADA_VALIDA = `mpe.estado <> 'cancelada' AND mpe.fecha_llegada BETWEEN ? AND ?`;
export const FECHA_LOTE = `COALESCE(mc.fecha_fin, mc.fecha_inicio, DATE(mc.created_at))`;
export const FECHA_ANALISIS = `COALESCE(a.fecha_salida, DATE(a.created_at))`;
// Tenor ponderado por toneladas secas (ignora entradas sin tenor).
export const TENOR_POND = `SUM(mpe.tenor * mpe.total_material_seco) / NULLIF(SUM(CASE WHEN mpe.tenor IS NOT NULL THEN mpe.total_material_seco END), 0)`;

// Toneladas secas "equivalentes" de una entrada: las medidas, o (si aún no se valoró: sin tenor ni humedad) el peso de báscula
// menos la humedad conocida. Sirve para saber cuánto material FÍSICO llegó; el resto de KPIs usa solo lo valorado.
export const TS_EQUIVALENTE = `COALESCE(mpe.total_material_seco, mpe.peso_llegada_planta * (1 - COALESCE(mpe.porcentaje_humedad, 0)), 0)`;

// Entradas con lo que ya aportaron a lotes de concentrado (ts = toneladas secas recibidas, ap = aportadas, sin_valorar = aún sin total seco).
// La fecha se llama `fecha`.
const ENTRADAS_CON_APORTE = `SELECT mpe.id, mpe.fecha_llegada AS fecha, ${TS_EQUIVALENTE} AS ts,
        (mpe.total_material_seco IS NULL) AS sin_valorar,
        COALESCE((SELECT SUM(pm.toneladas_seco_aportadas) FROM procesamiento_material pm WHERE pm.id_entrada = mpe.id), 0) AS ap
     FROM material_planta_entrada mpe`;

// Cada concepto de pago: su vista, cómo llegar a la fecha y qué columna es el tercero. Solo constantes.
const PAGO: Record<ConceptoPago, { vista: string; unir: string; fecha: string; extra: string; tercero: string }> = {
    material: { vista: 'v_estado_pago_material', unir: 'JOIN material_planta_entrada f ON f.id = v.id_entrada', fecha: 'f.fecha_llegada', extra: "AND f.estado <> 'cancelada'", tercero: 'v.minero' },
    flete:    { vista: 'v_estado_pago_flete',    unir: 'JOIN material_planta_entrada f ON f.id = v.id_entrada', fecha: 'f.fecha_llegada', extra: '', tercero: 'v.dueno_volqueta' },
    agua:     { vista: 'v_estado_agua',          unir: 'JOIN agua_planta f ON f.id = v.id_agua',                 fecha: 'f.fecha',         extra: '', tercero: 'v.dueno_volqueta' }
};

export const lim = (n: number): number => Math.max(1, Math.min(100, Math.trunc(Number(n)) || 10));

export class InformesRepository implements IInformesRepository {
    constructor(private db: Pool) {}

    private async filas(sql: string, params: any[] = []): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(sql, params);
        return rows;
    }
    private async fila(sql: string, params: any[] = []): Promise<any> {
        return (await this.filas(sql, params))[0] ?? {};
    }
    private rango(r: RangoFechas): any[] { return [r.desde, r.hasta]; }

    // ======================= MATERIAL Y VIAJES =======================

    kpisEntradas(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas,
                    COUNT(DISTINCT mpe.id_mina) AS minas_activas,
                    COALESCE(SUM(mpe.peso_llegada_planta), 0) AS ton_humedas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    COALESCE(SUM(mpe.total_material_seco IS NULL), 0) AS entradas_sin_valorar,
                    COALESCE(SUM(CASE WHEN mpe.total_material_seco IS NULL THEN mpe.peso_llegada_planta END), 0) AS ton_humedas_sin_valorar,
                    COALESCE(SUM(mpe.total_gramos), 0) AS gramos_au,
                    ${TENOR_POND} AS tenor_ponderado,
                    AVG(mpe.porcentaje_humedad) AS humedad_promedio,
                    COALESCE(SUM(mpe.precio_total), 0) AS valor_material,
                    COALESCE(SUM(mpe.total_costos_operativos), 0) AS costos_operativos,
                    COALESCE(SUM(mpe.excedente_calculado), 0) AS excedente,
                    COALESCE(SUM(mpe.total_material), 0) AS total_material
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}`, this.rango(r));
    }

    entradasPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(mpe.fecha_llegada, '%Y-%m') AS mes,
                    COUNT(*) AS entradas,
                    COALESCE(SUM(mpe.peso_llegada_planta), 0) AS ton_humedas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    COALESCE(SUM(mpe.total_gramos), 0) AS gramos_au,
                    ${TENOR_POND} AS tenor_ponderado,
                    COALESCE(SUM(mpe.precio_total), 0) AS valor_material
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}
             GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    topMinas(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mi.id AS id_mina, mi.nombre AS mina, COALESCE(mo.alias, mo.nombre) AS minero,
                    COUNT(*) AS entradas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    ${TENOR_POND} AS tenor_ponderado,
                    COALESCE(SUM(mpe.total_gramos), 0) AS gramos_au,
                    COALESCE(SUM(mpe.precio_total), 0) AS valor_material
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN minero mo ON mo.id = mi.id_minero
             WHERE ${ENTRADA_VALIDA}
             GROUP BY mi.id, mi.nombre, mo.alias, mo.nombre
             ORDER BY ton_secas DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    topMineros(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mo.id AS id_minero, COALESCE(mo.alias, mo.nombre) AS minero,
                    COUNT(*) AS entradas,
                    COUNT(DISTINCT mi.id) AS minas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    ${TENOR_POND} AS tenor_ponderado,
                    COALESCE(SUM(mpe.total_gramos), 0) AS gramos_au,
                    COALESCE(SUM(mpe.precio_total), 0) AS valor_material
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina
             JOIN minero mo ON mo.id = mi.id_minero
             WHERE ${ENTRADA_VALIDA}
             GROUP BY mo.id, mo.alias, mo.nombre
             ORDER BY ton_secas DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    entradasPorTipoMaterial(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT tm.nombre AS tipo_material, COUNT(*) AS entradas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    ${TENOR_POND} AS tenor_ponderado
             FROM material_planta_entrada mpe
             JOIN tipos_material tm ON tm.id = mpe.id_tipo_material
             WHERE ${ENTRADA_VALIDA}
             GROUP BY tm.id, tm.nombre ORDER BY ton_secas DESC`, this.rango(r));
    }

    entradasPorZona(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT COALESCE(z.nombre, 'Sin zona') AS zona, COUNT(*) AS entradas,
                    COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas,
                    COALESCE(SUM(mpe.costo_volqueta), 0) AS flete
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN zona z ON z.id = mi.id_zona
             WHERE ${ENTRADA_VALIDA}
             GROUP BY z.id, z.nombre ORDER BY ton_secas DESC`, this.rango(r));
    }

    distribucionTenor(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT rango, orden, COUNT(*) AS entradas, COALESCE(SUM(ton), 0) AS ton_secas FROM (
                SELECT mpe.total_material_seco AS ton,
                       CASE WHEN mpe.tenor IS NULL THEN 'Sin tenor'
                            WHEN mpe.tenor < 2  THEN '< 2'
                            WHEN mpe.tenor < 4  THEN '2 a 4'
                            WHEN mpe.tenor < 6  THEN '4 a 6'
                            WHEN mpe.tenor < 10 THEN '6 a 10'
                            ELSE '≥ 10' END AS rango,
                       CASE WHEN mpe.tenor IS NULL THEN 0
                            WHEN mpe.tenor < 2  THEN 1
                            WHEN mpe.tenor < 4  THEN 2
                            WHEN mpe.tenor < 6  THEN 3
                            WHEN mpe.tenor < 10 THEN 4
                            ELSE 5 END AS orden
                FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}
             ) t GROUP BY rango, orden ORDER BY orden`, this.rango(r));
    }

    entradasPorEstado(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT mpe.estado, COUNT(*) AS entradas, COALESCE(SUM(mpe.total_material_seco), 0) AS ton_secas
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}
             GROUP BY mpe.estado ORDER BY entradas DESC`, this.rango(r));
    }

    inventarioLotesPorEstado(): Promise<any[]> {
        return this.filas(
            `SELECT il.condicion_material AS condicion, il.estado, COUNT(*) AS lotes,
                    COALESCE(SUM(il.toneladas_iniciales), 0) AS ton_iniciales,
                    COALESCE(SUM(il.toneladas_disponibles), 0) AS ton_disponibles
             FROM inventario_lotes il
             GROUP BY il.condicion_material, il.estado ORDER BY il.condicion_material, il.estado`);
    }

    viajesPorEstado(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT v.estado, COUNT(*) AS viajes,
                    COALESCE(SUM(v.total_viaje), 0) AS total_viaje,
                    COALESCE(SUM(v.maquila), 0) AS maquila,
                    COALESCE(SUM(v.total_grs_au_venta), 0) AS gramos_au_venta
             FROM viaje v WHERE v.fecha BETWEEN ? AND ?
             GROUP BY v.estado`, this.rango(r));
    }

    viajesPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(v.fecha, '%Y-%m') AS mes, COUNT(*) AS viajes,
                    COALESCE(SUM(v.total_viaje), 0) AS total_viaje,
                    COALESCE(SUM(v.maquila), 0) AS maquila,
                    COALESCE(SUM(v.total_grs_au_venta), 0) AS gramos_au_venta
             FROM viaje v WHERE v.fecha BETWEEN ? AND ?
             GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    ultimosViajes(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT v.id, v.numero_viaje, v.fecha, v.estado, v.total_viaje, v.maquila,
                    v.au_promedio_compra, v.tenor_au_venta, v.total_grs_au_venta
             FROM viaje v WHERE v.fecha BETWEEN ? AND ?
             ORDER BY v.fecha DESC, v.id DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    async contarEntradasSinTenor(r: RangoFechas): Promise<number> {
        const f = await this.fila(
            `SELECT COUNT(*) AS n FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA} AND mpe.tenor IS NULL`, this.rango(r));
        return Number(f.n ?? 0);
    }

    async contarEntradasPendientesViejas(dias: number): Promise<number> {
        const d = Math.max(1, Math.trunc(Number(dias)) || 15);
        const f = await this.fila(
            `SELECT COUNT(*) AS n FROM material_planta_entrada mpe
             WHERE mpe.estado = 'pendiente' AND mpe.fecha_llegada < DATE_SUB(CURDATE(), INTERVAL ${d} DAY)`);
        return Number(f.n ?? 0);
    }

    // ======================= PAGADO VS SIN PAGAR =======================
    // Todo sale de las vistas v_estado_* (la misma fuente que usan los módulos de pago). El SQL se arma SOLO con
    // las constantes de PAGO (nunca con datos del usuario); las fechas van por placeholders.
    // OJO: v.saldo_pendiente es NULL cuando la entrada no tiene cuenta por pagar; por eso el saldo se calcula como valor − pagado.

    pagosPorEstado(c: ConceptoPago, r: RangoFechas): Promise<any[]> {
        const p = PAGO[c];
        return this.filas(
            `SELECT v.estado_pago AS estado, COUNT(*) AS registros,
                    COALESCE(SUM(v.valor_total), 0) AS valor,
                    COALESCE(SUM(v.total_pagado), 0) AS pagado,
                    COALESCE(SUM(v.valor_total - COALESCE(v.total_pagado, 0)), 0) AS saldo
             FROM ${p.vista} v ${p.unir} WHERE ${p.fecha} BETWEEN ? AND ? ${p.extra}
             GROUP BY v.estado_pago`, this.rango(r));
    }

    pagosPorMes(c: ConceptoPago, r: RangoFechas): Promise<any[]> {
        const p = PAGO[c];
        return this.filas(
            `SELECT DATE_FORMAT(${p.fecha}, '%Y-%m') AS mes,
                    COALESCE(SUM(v.valor_total), 0) AS valor,
                    COALESCE(SUM(v.total_pagado), 0) AS pagado,
                    COALESCE(SUM(v.valor_total - COALESCE(v.total_pagado, 0)), 0) AS saldo
             FROM ${p.vista} v ${p.unir} WHERE ${p.fecha} BETWEEN ? AND ? ${p.extra}
             GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    saldoPorTercero(c: ConceptoPago, r: RangoFechas, limite: number): Promise<any[]> {
        const p = PAGO[c];
        return this.filas(
            `SELECT COALESCE(${p.tercero}, 'Sin asignar') AS tercero, COUNT(*) AS registros,
                    COALESCE(SUM(v.valor_total), 0) AS valor,
                    COALESCE(SUM(v.total_pagado), 0) AS pagado,
                    COALESCE(SUM(v.valor_total - COALESCE(v.total_pagado, 0)), 0) AS saldo
             FROM ${p.vista} v ${p.unir} WHERE ${p.fecha} BETWEEN ? AND ? ${p.extra}
             GROUP BY ${p.tercero} HAVING saldo > 0
             ORDER BY saldo DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    async contarEntradasSinCuentaPorPagar(r: RangoFechas): Promise<number> {
        const f = await this.fila(
            `SELECT COUNT(*) AS n FROM material_planta_entrada mpe
             WHERE ${ENTRADA_VALIDA} AND NOT EXISTS (
                SELECT 1 FROM cuentas_por_pagar_relacion cpr
                JOIN cuentas_por_pagar cp ON cp.id = cpr.id_cuenta_pagar AND cp.estado <> 'anulado'
                WHERE cpr.id_entrada = mpe.id AND cpr.subtipo = 'material')`, this.rango(r));
        return Number(f.n ?? 0);
    }

    // ======================= EMBUDO MATERIAL → LOTE → VIAJE =======================

    // Por entrada: lo aportado a lotes nunca cuenta más que lo recibido (LEAST) ni resta (GREATEST ≥ 0).
    embudoMaterialCrudo(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas,
                    COALESCE(SUM(t.ts), 0) AS recibido,
                    COALESCE(SUM(LEAST(t.ts, t.ap)), 0) AS procesado,
                    COALESCE(SUM(GREATEST(t.ts - t.ap, 0)), 0) AS sin_procesar,
                    COALESCE(SUM(CASE WHEN t.ap = 0 THEN 1 ELSE 0 END), 0) AS entradas_sin_lote,
                    COALESCE(SUM(CASE WHEN t.sin_valorar THEN t.ts END), 0) AS sin_valorar,
                    COALESCE(SUM(CASE WHEN t.sin_valorar THEN 1 ELSE 0 END), 0) AS entradas_sin_valorar
             FROM (${ENTRADAS_CON_APORTE} WHERE ${ENTRADA_VALIDA}) t`, this.rango(r));
    }

    antiguedadSinProcesar(): Promise<any[]> {
        return this.filas(
            `SELECT rango, orden, COUNT(*) AS entradas, COALESCE(SUM(GREATEST(ts - ap, 0)), 0) AS ton_secas FROM (
                SELECT t.ts, t.ap,
                       CASE WHEN DATEDIFF(CURDATE(), t.fecha) <= 15 THEN '0 a 15 días'
                            WHEN DATEDIFF(CURDATE(), t.fecha) <= 30 THEN '16 a 30 días'
                            WHEN DATEDIFF(CURDATE(), t.fecha) <= 60 THEN '31 a 60 días'
                            ELSE 'Más de 60 días' END AS rango,
                       CASE WHEN DATEDIFF(CURDATE(), t.fecha) <= 15 THEN 1
                            WHEN DATEDIFF(CURDATE(), t.fecha) <= 30 THEN 2
                            WHEN DATEDIFF(CURDATE(), t.fecha) <= 60 THEN 3
                            ELSE 4 END AS orden
                FROM (${ENTRADAS_CON_APORTE} WHERE mpe.estado <> 'cancelada') t
                WHERE t.ts > t.ap
             ) x GROUP BY rango, orden ORDER BY orden`);
    }

    // Líneas de viaje de los lotes del rango. El remanente se excluye: es el sobrante de un viaje anterior, ya contado allá.
    concentradoEnViajes(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COALESCE(SUM(CASE WHEN v.estado = 'despachado' THEN vm.concentrado_seco END), 0) AS despachado,
                    COALESCE(SUM(CASE WHEN v.estado = 'almacenado' THEN vm.concentrado_seco END), 0) AS en_viaje_armado,
                    COUNT(DISTINCT CASE WHEN v.estado = 'almacenado' THEN v.id END) AS viajes_armados_sin_despachar
             FROM viaje_material vm
             JOIN viaje v ON v.id = vm.id_viaje
             JOIN material_concentrado mc ON mc.id = vm.id_material_concentrado
             WHERE vm.es_remanente = 0 AND ${FECHA_LOTE} BETWEEN ? AND ?`, this.rango(r));
    }

    // ======================= PROCESAMIENTO Y ANÁLISIS =======================

    kpisLotes(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS lotes,
                    COALESCE(SUM(mc.material_seco_procesado), 0) AS ton_procesadas,
                    COALESCE(SUM(mc.toneladas_humedo), 0) AS ton_concentrado_humedo,
                    COALESCE(SUM(mc.toneladas_seco), 0) AS ton_concentrado_seco,
                    COALESCE(SUM(mc.toneladas_disponibles), 0) AS ton_disponibles,
                    COALESCE(SUM(mc.maquila_total), 0) AS maquila_total,
                    COALESCE(SUM(mc.merma_au), 0) AS merma_au,
                    COALESCE(SUM(mc.merma_ag), 0) AS merma_ag,
                    AVG(mc.porcentaje_humedad) AS humedad_promedio
             FROM material_concentrado mc WHERE ${FECHA_LOTE} BETWEEN ? AND ?`, this.rango(r));
    }

    lotesPorEstado(): Promise<any[]> {
        return this.filas(
            `SELECT mc.estado, COUNT(*) AS lotes,
                    COALESCE(SUM(mc.toneladas_seco), 0) AS ton_concentrado_seco,
                    COALESCE(SUM(mc.toneladas_disponibles), 0) AS ton_disponibles
             FROM material_concentrado mc GROUP BY mc.estado`);
    }

    lotesPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(${FECHA_LOTE}, '%Y-%m') AS mes, COUNT(*) AS lotes,
                    COALESCE(SUM(mc.material_seco_procesado), 0) AS ton_procesadas,
                    COALESCE(SUM(mc.toneladas_seco), 0) AS ton_concentrado_seco,
                    COALESCE(SUM(mc.maquila_total), 0) AS maquila_total,
                    COALESCE(SUM(mc.merma_au), 0) AS merma_au
             FROM material_concentrado mc WHERE ${FECHA_LOTE} BETWEEN ? AND ?
             GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    procesosUsados(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COALESCE(SUM(mc.hizo_molienda), 0) AS molienda,
                    COALESCE(SUM(mc.hizo_flotacion), 0) AS flotacion,
                    COALESCE(SUM(mc.hizo_relave), 0) AS relave,
                    COALESCE(SUM(mc.hizo_filtroprensa), 0) AS filtroprensa
             FROM material_concentrado mc WHERE ${FECHA_LOTE} BETWEEN ? AND ?`, this.rango(r));
    }

    lotesRecientes(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mc.id, mc.codigo, mc.estado, mc.fecha_inicio, mc.fecha_fin,
                    mc.material_seco_procesado, mc.toneladas_seco, mc.toneladas_disponibles,
                    mc.maquila_total, mc.merma_au, mc.merma_ag,
                    mc.hizo_molienda, mc.hizo_flotacion, mc.hizo_relave, mc.hizo_filtroprensa
             FROM material_concentrado mc WHERE ${FECHA_LOTE} BETWEEN ? AND ?
             ORDER BY ${FECHA_LOTE} DESC, mc.id DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    analisisPorTipo(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT ta.nombre AS tipo, COUNT(*) AS analisis,
                    AVG(a.au_gr_x_ton) AS au_gr_x_ton_promedio,
                    AVG(a.au_concentrado) AS au_concentrado_promedio,
                    AVG(a.ag_gr_x_ton) AS ag_gr_x_ton_promedio,
                    COALESCE(SUM(a.valor_analisis), 0) AS costo
             FROM analisis a JOIN tipos_analisis ta ON ta.id = a.id_tipo_analisis
             WHERE ${FECHA_ANALISIS} BETWEEN ? AND ?
             GROUP BY ta.id, ta.nombre ORDER BY analisis DESC`, this.rango(r));
    }

    analisisPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(${FECHA_ANALISIS}, '%Y-%m') AS mes, COUNT(*) AS analisis,
                    AVG(CASE WHEN ta.nombre = 'Cabeza' THEN a.au_gr_x_ton END) AS au_cabeza_promedio,
                    AVG(CASE WHEN ta.nombre = 'Concentrado' THEN a.au_concentrado END) AS au_concentrado_promedio,
                    COALESCE(SUM(a.valor_analisis), 0) AS costo
             FROM analisis a JOIN tipos_analisis ta ON ta.id = a.id_tipo_analisis
             WHERE ${FECHA_ANALISIS} BETWEEN ? AND ?
             GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    analisisPorLaboratorio(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT COALESCE(p.alias, p.nombre, 'Sin laboratorio') AS laboratorio, COUNT(*) AS analisis,
                    COALESCE(SUM(a.valor_analisis), 0) AS costo
             FROM analisis a LEFT JOIN proveedores p ON p.id = a.id_laboratorio
             WHERE ${FECHA_ANALISIS} BETWEEN ? AND ?
             GROUP BY p.id, p.alias, p.nombre ORDER BY analisis DESC`, this.rango(r));
    }

    analisisPendientesDePago(): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS analisis, COALESCE(SUM(a.valor_analisis), 0) AS valor
             FROM analisis a WHERE a.estado_pago IN ('pendiente', 'parcial')`);
    }

    async contarLotesEnProcesoViejos(dias: number): Promise<number> {
        const d = Math.max(1, Math.trunc(Number(dias)) || 15);
        const f = await this.fila(
            `SELECT COUNT(*) AS n FROM material_concentrado mc
             WHERE mc.estado = 'en_proceso' AND mc.fecha_inicio < DATE_SUB(CURDATE(), INTERVAL ${d} DAY)`);
        return Number(f.n ?? 0);
    }
}
