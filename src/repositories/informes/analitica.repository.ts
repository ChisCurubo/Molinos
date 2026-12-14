import { Pool } from 'mysql2/promise';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IAnaliticaRepository } from '../../ports/informes/repository_port/analitica.repository.interface';
import { ENTRADA_VALIDA, FECHA_LOTE, FECHA_ANALISIS, TENOR_POND, TS_EQUIVALENTE, lim } from './informes.repository';

// Solo lectura, todo con placeholders. Los LIMIT se validan con lim() y se escriben en el SQL (execute() falla con LIMIT ?).
const TS = 'COALESCE(mpe.total_material_seco, 0)';
// Último análisis de CABEZA (tipo 1) con ley, por entrada: es el "analizado" contra el que se compara el tenor pagado.
const ULT_CABEZA = `(SELECT MAX(a2.id) FROM analisis a2 WHERE a2.id_entrada = mpe.id AND a2.id_tipo_analisis = 1 AND a2.au_gr_x_ton IS NOT NULL)`;
const CON_CABEZA = `material_planta_entrada mpe JOIN analisis a ON a.id = ${ULT_CABEZA}`;
const VALORADA = `mpe.total_material_seco IS NOT NULL`;   // rentabilidad solo con entradas ya valoradas (tenor/humedad medidos)
const ATIPICO_GR_T = 100;       // g/t: un análisis de cabeza por encima de esto casi seguro es error de captura (el tenor pagado máximo en la BD es 18)
const TOLERANCIA_TENOR = 0.05;   // g/t: por debajo de esto se considera que pagado y analizado coinciden

export class AnaliticaRepository implements IAnaliticaRepository {
    constructor(private db: Pool) {}

    private async filas(sql: string, params: any[] = []): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(sql, params);
        return rows;
    }
    private async fila(sql: string, params: any[] = []): Promise<any> { return (await this.filas(sql, params))[0] ?? {}; }
    private rango(r: RangoFechas): any[] { return [r.desde, r.hasta]; }

    // ======================= TRAZABILIDAD DE UN LOTE =======================

    viajesDeLote(idLote: number): Promise<any[]> {
        return this.filas(
            `SELECT v.id AS id_viaje, v.numero_viaje, v.fecha, v.estado, vm.es_remanente, vm.concentrado_seco
             FROM viaje_material vm JOIN viaje v ON v.id = vm.id_viaje
             WHERE vm.id_material_concentrado = ? ORDER BY v.fecha, v.id`, [idLote]);
    }

    tiemposLote(idLote: number): Promise<any> {
        return this.fila(
            `SELECT mc.fecha_inicio, mc.fecha_fin,
                    (SELECT MIN(m.fecha_llegada) FROM procesamiento_material pm JOIN material_planta_entrada m ON m.id = pm.id_entrada
                      WHERE pm.id_material_concentrado = mc.id) AS primera_llegada,
                    (SELECT MAX(m.fecha_llegada) FROM procesamiento_material pm JOIN material_planta_entrada m ON m.id = pm.id_entrada
                      WHERE pm.id_material_concentrado = mc.id) AS ultima_llegada,
                    (SELECT MIN(v.fecha) FROM viaje_material vm JOIN viaje v ON v.id = vm.id_viaje
                      WHERE vm.id_material_concentrado = mc.id AND vm.es_remanente = 0) AS primer_viaje
             FROM material_concentrado mc WHERE mc.id = ?`, [idLote]);
    }

    // ======================= CALIDAD =======================

    calidadKpis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas, SUM(mpe.tenor IS NOT NULL) AS con_tenor,
                    ${TENOR_POND} AS tenor_ponderado, STDDEV_SAMP(mpe.tenor) AS tenor_desv,
                    MIN(mpe.tenor) AS tenor_min, MAX(mpe.tenor) AS tenor_max,
                    AVG(mpe.porcentaje_humedad) AS humedad_promedio, MAX(mpe.porcentaje_humedad) AS humedad_max
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}`, this.rango(r));
    }

    calidadPorMina(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mi.id AS id_mina, mi.nombre AS mina, COALESCE(mo.alias, mo.nombre) AS minero,
                    COUNT(*) AS entradas, SUM(mpe.tenor IS NOT NULL) AS con_tenor,
                    COALESCE(SUM(${TS}), 0) AS ton_secas,
                    ${TENOR_POND} AS tenor_ponderado, AVG(mpe.tenor) AS tenor_promedio, STDDEV_SAMP(mpe.tenor) AS tenor_desv,
                    MIN(mpe.tenor) AS tenor_min, MAX(mpe.tenor) AS tenor_max, AVG(mpe.porcentaje_humedad) AS humedad_promedio
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina LEFT JOIN minero mo ON mo.id = mi.id_minero
             WHERE ${ENTRADA_VALIDA}
             GROUP BY mi.id, mi.nombre, mo.alias, mo.nombre ORDER BY ton_secas DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    calidadPorMinero(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mo.id AS id_minero, COALESCE(mo.alias, mo.nombre) AS minero,
                    COUNT(*) AS entradas, SUM(mpe.tenor IS NOT NULL) AS con_tenor, COUNT(DISTINCT mi.id) AS minas,
                    COALESCE(SUM(${TS}), 0) AS ton_secas,
                    ${TENOR_POND} AS tenor_ponderado, AVG(mpe.tenor) AS tenor_promedio, STDDEV_SAMP(mpe.tenor) AS tenor_desv,
                    MIN(mpe.tenor) AS tenor_min, MAX(mpe.tenor) AS tenor_max, AVG(mpe.porcentaje_humedad) AS humedad_promedio
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina JOIN minero mo ON mo.id = mi.id_minero
             WHERE ${ENTRADA_VALIDA}
             GROUP BY mo.id, mo.alias, mo.nombre ORDER BY ton_secas DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    tenorMensualPorMina(r: RangoFechas, idMinas: number[]): Promise<any[]> {
        if (!idMinas.length) return Promise.resolve([]);
        const ids = idMinas.map(Number).filter(Number.isInteger);
        return this.filas(
            `SELECT DATE_FORMAT(mpe.fecha_llegada, '%Y-%m') AS mes, mi.id AS id_mina, mi.nombre AS mina,
                    ${TENOR_POND} AS tenor_ponderado, COALESCE(SUM(${TS}), 0) AS ton_secas
             FROM material_planta_entrada mpe JOIN mina mi ON mi.id = mpe.id_mina
             WHERE ${ENTRADA_VALIDA} AND mi.id IN (${ids.map(() => '?').join(',')})
             GROUP BY mes, mi.id, mi.nombre ORDER BY mes`, [...this.rango(r), ...ids]);
    }

    distribucionHumedad(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT rango, orden, COUNT(*) AS entradas, COALESCE(SUM(ts), 0) AS ton_secas FROM (
                SELECT ${TS} AS ts,
                       CASE WHEN mpe.porcentaje_humedad < 0.05 THEN '< 5 %' WHEN mpe.porcentaje_humedad < 0.10 THEN '5 a 10 %'
                            WHEN mpe.porcentaje_humedad < 0.15 THEN '10 a 15 %' ELSE '≥ 15 %' END AS rango,
                       CASE WHEN mpe.porcentaje_humedad < 0.05 THEN 1 WHEN mpe.porcentaje_humedad < 0.10 THEN 2
                            WHEN mpe.porcentaje_humedad < 0.15 THEN 3 ELSE 4 END AS orden
                FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}
             ) t GROUP BY rango, orden ORDER BY orden`, this.rango(r));
    }

    // ======================= RENTABILIDAD =======================
    // Costos de la entrada (columnas propias de material_planta_entrada) y excedente_calculado como beneficio de la empresa.
    private static readonly COSTOS = `
        COALESCE(SUM(mpe.precio_total), 0) AS material, COALESCE(SUM(mpe.costo_volqueta), 0) AS flete,
        COALESCE(SUM(mpe.costo_cargue), 0) AS cargue, COALESCE(SUM(mpe.costo_bascula), 0) AS bascula,
        COALESCE(SUM(mpe.costo_maquila), 0) AS maquila, COALESCE(SUM(mpe.costo_adicional), 0) AS adicional,
        COALESCE(SUM(mpe.total_material), 0) AS costo_total, COALESCE(SUM(mpe.excedente_calculado), 0) AS excedente,
        COALESCE(SUM(mpe.total_gramos), 0) AS gramos_au, COALESCE(SUM(${TS}), 0) AS ton_secas`;

    rentabilidadKpis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas, ${AnaliticaRepository.COSTOS},
                    (SELECT COUNT(*) FROM material_planta_entrada x WHERE x.estado <> 'cancelada' AND x.fecha_llegada BETWEEN ? AND ? AND x.total_material_seco IS NULL) AS sin_valorar
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA} AND ${VALORADA}`, [...this.rango(r), ...this.rango(r)]);
    }

    rentabilidadPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(mpe.fecha_llegada, '%Y-%m') AS mes, ${AnaliticaRepository.COSTOS}
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA} AND ${VALORADA} GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    rentabilidadPorMina(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mi.id AS id_mina, mi.nombre AS mina, COALESCE(mo.alias, mo.nombre) AS minero, COUNT(*) AS entradas,
                    ${AnaliticaRepository.COSTOS}
             FROM material_planta_entrada mpe JOIN mina mi ON mi.id = mpe.id_mina LEFT JOIN minero mo ON mo.id = mi.id_minero
             WHERE ${ENTRADA_VALIDA} AND ${VALORADA} GROUP BY mi.id, mi.nombre, mo.alias, mo.nombre
             ORDER BY excedente DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    // ======================= CICLO =======================
    // Un registro por lote. Los días se calculan en SQL; el service decide cuáles son válidos (≥ 0).
    cicloLotes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT mc.id, mc.codigo, mc.estado, mc.fecha_inicio, mc.fecha_fin, DATE_FORMAT(${FECHA_LOTE}, '%Y-%m') AS mes,
                    (SELECT AVG(DATEDIFF(mc.fecha_inicio, m.fecha_llegada)) FROM procesamiento_material pm
                       JOIN material_planta_entrada m ON m.id = pm.id_entrada WHERE pm.id_material_concentrado = mc.id) AS dias_acopio,
                    CASE WHEN mc.fecha_fin IS NOT NULL AND mc.fecha_inicio IS NOT NULL THEN DATEDIFF(mc.fecha_fin, mc.fecha_inicio) END AS dias_proceso,
                    CASE WHEN mc.fecha_fin IS NULL AND mc.fecha_inicio IS NOT NULL THEN DATEDIFF(CURDATE(), mc.fecha_inicio) END AS dias_abierto,
                    (SELECT DATEDIFF(MIN(v.fecha), mc.fecha_fin) FROM viaje_material vm JOIN viaje v ON v.id = vm.id_viaje
                       WHERE vm.id_material_concentrado = mc.id AND vm.es_remanente = 0) AS dias_a_viaje
             FROM material_concentrado mc WHERE ${FECHA_LOTE} BETWEEN ? AND ? ORDER BY mc.id`, this.rango(r));
    }

    // ======================= LABORATORIO =======================

    coberturaEntradas(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas,
                    COALESCE(SUM(EXISTS(SELECT 1 FROM analisis a WHERE a.id_entrada = mpe.id AND a.id_tipo_analisis = 1)), 0) AS con_cabeza,
                    COALESCE(SUM(CASE WHEN NOT EXISTS(SELECT 1 FROM analisis a WHERE a.id_entrada = mpe.id AND a.id_tipo_analisis = 1)
                                      THEN ${TS_EQUIVALENTE} END), 0) AS ton_sin_cabeza
             FROM material_planta_entrada mpe WHERE ${ENTRADA_VALIDA}`, this.rango(r));
    }

    // Un lote "en_proceso" aún no tiene concentrado que analizar: no cuenta como faltante.
    coberturaLotes(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS lotes,
                    COALESCE(SUM(EXISTS(SELECT 1 FROM analisis a WHERE a.id_material_concentrado = mc.id AND a.id_tipo_analisis = 2)), 0) AS con_analisis
             FROM material_concentrado mc WHERE mc.estado <> 'en_proceso' AND ${FECHA_LOTE} BETWEEN ? AND ?`, this.rango(r));
    }

    analisisSinLaboratorio(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS analisis, COALESCE(SUM(a.id_laboratorio IS NULL), 0) AS sin_laboratorio,
                    COALESCE(SUM(a.numero_analisis IS NULL OR a.numero_analisis = ''), 0) AS sin_numero
             FROM analisis a WHERE ${FECHA_ANALISIS} BETWEEN ? AND ?`, this.rango(r));
    }

    // "Brecha" = analizado − pagado. Positiva: se pagó MENOS ley de la que dio el análisis. gramos_diferencia = brecha × ton secas.
    brechaKpis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas, COALESCE(SUM(${TS}), 0) AS ton_secas,
                    SUM(mpe.tenor * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_pagado,
                    SUM(a.au_gr_x_ton * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_analizado,
                    COALESCE(SUM(CASE WHEN mpe.tenor < a.au_gr_x_ton - ${TOLERANCIA_TENOR} THEN 1 ELSE 0 END), 0) AS pagado_menor,
                    COALESCE(SUM(CASE WHEN mpe.tenor > a.au_gr_x_ton + ${TOLERANCIA_TENOR} THEN 1 ELSE 0 END), 0) AS pagado_mayor,
                    COALESCE(SUM((a.au_gr_x_ton - mpe.tenor) * ${TS}), 0) AS gramos_diferencia,
                    -- mismas métricas sin los análisis atípicos (> ${ATIPICO_GR_T} g/t)
                    COALESCE(SUM(CASE WHEN a.au_gr_x_ton > ${ATIPICO_GR_T} THEN 1 ELSE 0 END), 0) AS atipicos,
                    COALESCE(SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN 1 ELSE 0 END), 0) AS n_normal,
                    COALESCE(SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN ${TS} END), 0) AS ton_normal,
                    SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN mpe.tenor * ${TS} END) / NULLIF(SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN ${TS} END), 0) AS tenor_pagado_normal,
                    SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN a.au_gr_x_ton * ${TS} END) / NULLIF(SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN ${TS} END), 0) AS tenor_analizado_normal,
                    COALESCE(SUM(CASE WHEN a.au_gr_x_ton <= ${ATIPICO_GR_T} THEN (a.au_gr_x_ton - mpe.tenor) * ${TS} END), 0) AS gramos_diferencia_normal
             FROM ${CON_CABEZA} WHERE ${ENTRADA_VALIDA} AND mpe.tenor IS NOT NULL`, this.rango(r));
    }

    brechaPorMes(r: RangoFechas): Promise<any[]> {
        return this.filas(
            `SELECT DATE_FORMAT(mpe.fecha_llegada, '%Y-%m') AS mes, COUNT(*) AS entradas,
                    SUM(mpe.tenor * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_pagado,
                    SUM(a.au_gr_x_ton * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_analizado,
                    COALESCE(SUM((a.au_gr_x_ton - mpe.tenor) * ${TS}), 0) AS gramos_diferencia
             FROM ${CON_CABEZA} WHERE ${ENTRADA_VALIDA} AND mpe.tenor IS NOT NULL GROUP BY mes ORDER BY mes`, this.rango(r));
    }

    brechaPorMina(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mi.id AS id_mina, mi.nombre AS mina, COUNT(*) AS entradas, COALESCE(SUM(${TS}), 0) AS ton_secas,
                    SUM(mpe.tenor * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_pagado,
                    SUM(a.au_gr_x_ton * ${TS}) / NULLIF(SUM(${TS}), 0) AS tenor_analizado,
                    COALESCE(SUM((a.au_gr_x_ton - mpe.tenor) * ${TS}), 0) AS gramos_diferencia
             FROM ${CON_CABEZA} JOIN mina mi ON mi.id = mpe.id_mina
             WHERE ${ENTRADA_VALIDA} AND mpe.tenor IS NOT NULL
             GROUP BY mi.id, mi.nombre ORDER BY ABS(gramos_diferencia) DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    brechaTopEntradas(r: RangoFechas, limite: number): Promise<any[]> {
        return this.filas(
            `SELECT mpe.id AS id_entrada, mpe.numero_volqueta, mpe.fecha_llegada, mi.nombre AS mina,
                    mpe.tenor AS tenor_pagado, a.au_gr_x_ton AS tenor_analizado, a.numero_analisis,
                    (a.au_gr_x_ton - mpe.tenor) AS brecha, ${TS} AS ton_secas, (a.au_gr_x_ton - mpe.tenor) * ${TS} AS gramos_diferencia
             FROM ${CON_CABEZA} JOIN mina mi ON mi.id = mpe.id_mina
             WHERE ${ENTRADA_VALIDA} AND mpe.tenor IS NOT NULL
             ORDER BY ABS(a.au_gr_x_ton - mpe.tenor) DESC LIMIT ${lim(limite)}`, this.rango(r));
    }

    reanalisis(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS entradas, AVG(t.dispersion) AS dispersion_promedio, MAX(t.dispersion) AS dispersion_max FROM (
                SELECT a.id_entrada, MAX(a.au_gr_x_ton) - MIN(a.au_gr_x_ton) AS dispersion
                FROM analisis a JOIN material_planta_entrada mpe ON mpe.id = a.id_entrada
                WHERE ${ENTRADA_VALIDA} AND a.id_tipo_analisis = 1 AND a.au_gr_x_ton IS NOT NULL
                GROUP BY a.id_entrada HAVING COUNT(*) > 1) t`, this.rango(r));
    }

    demoraLaboratorio(r: RangoFechas): Promise<any> {
        return this.fila(
            `SELECT COUNT(*) AS analisis, AVG(DATEDIFF(a.fecha_salida, mpe.fecha_llegada)) AS dias_promedio,
                    MAX(DATEDIFF(a.fecha_salida, mpe.fecha_llegada)) AS dias_max
             FROM analisis a JOIN material_planta_entrada mpe ON mpe.id = a.id_entrada
             WHERE ${ENTRADA_VALIDA} AND a.fecha_salida IS NOT NULL AND DATEDIFF(a.fecha_salida, mpe.fecha_llegada) >= 0`, this.rango(r));
    }
}
