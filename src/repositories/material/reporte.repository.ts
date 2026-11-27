import { Pool } from 'mysql2/promise';
import { IReporteRepository } from '../../ports/material/reporte.interface';

// Solo lectura. Todo con placeholders; las listas de ids se arman con `?` generados.
export class ReporteRepository implements IReporteRepository {
    constructor(private db: Pool) {}

    private marcas(n: number): string { return Array(n).fill('?').join(','); }

    async listarViajes(f: { ids?: number[]; desde?: string; hasta?: string; id_minero?: number }): Promise<any[]> {
        const where: string[] = ['1=1'];
        const params: any[] = [];
        if (f.ids && f.ids.length) { where.push(`v.id IN (${this.marcas(f.ids.length)})`); params.push(...f.ids); }
        if (f.desde) { where.push('v.fecha >= ?'); params.push(f.desde); }
        if (f.hasta) { where.push('v.fecha <= ?'); params.push(f.hasta); }
        if (f.id_minero) {
            where.push(`v.id IN (
                SELECT vm.id_viaje FROM viaje_material vm
                JOIN procesamiento_material pm ON pm.id_material_concentrado = vm.id_material_concentrado
                JOIN material_planta_entrada mpe ON mpe.id = pm.id_entrada
                JOIN mina mi ON mi.id = mpe.id_mina
                WHERE mi.id_minero = ?)`);
            params.push(f.id_minero);
        }
        const [rows] = await this.db.execute<any[]>(
            `SELECT v.id, v.numero_viaje, v.fecha, v.estado, v.comentarios
             FROM viaje v WHERE ${where.join(' AND ')} ORDER BY v.fecha ASC, v.id ASC`, params);
        return rows;
    }

    async obtenerLineasDeViajes(idViajes: number[]): Promise<any[]> {
        if (!idViajes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT vm.id AS id_linea, vm.id_viaje, vm.id_material_concentrado AS id_lote,
                    vm.es_remanente, vm.id_viaje_origen, vm.concepto,
                    vm.total_concentrado_humedo, vm.concentrado_seco, vm.porcentaje_humedad,
                    vm.costo_maquila, vm.valor_total_con_gastos, vm.au_promedio_compra,
                    vm.tenor_au_venta, vm.total_grs_au_venta, vm.tenor_ag, vm.total_grs_ag_venta
             FROM viaje_material vm
             WHERE vm.id_viaje IN (${this.marcas(idViajes.length)}) ORDER BY vm.id_viaje, vm.id`, idViajes);
        return rows;
    }

    async obtenerLineasDeLotes(idLotes: number[]): Promise<any[]> {
        if (!idLotes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT vm.id AS id_linea, vm.id_viaje, v.numero_viaje, v.fecha AS fecha_viaje,
                    vm.id_material_concentrado AS id_lote, vm.es_remanente,
                    vm.total_concentrado_humedo, vm.concentrado_seco,
                    vm.costo_maquila, vm.valor_total_con_gastos,
                    vm.total_grs_au_venta, vm.total_grs_ag_venta
             FROM viaje_material vm JOIN viaje v ON v.id = vm.id_viaje
             WHERE vm.id_material_concentrado IN (${this.marcas(idLotes.length)})
             ORDER BY v.fecha, v.id, vm.id`, idLotes);
        return rows;
    }

    async obtenerLotes(idLotes: number[]): Promise<any[]> {
        if (!idLotes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT id, codigo, estado, fecha_inicio, fecha_fin, porcentaje_humedad,
                    toneladas_humedo, toneladas_seco, toneladas_disponibles,
                    material_seco_procesado, precio_maquila_por_ton, maquila_total,
                    merma_au, merma_ag
             FROM material_concentrado WHERE id IN (${this.marcas(idLotes.length)})`, idLotes);
        return rows;
    }

    async obtenerAportesDeLotes(idLotes: number[]): Promise<any[]> {
        if (!idLotes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT pm.id_material_concentrado AS id_lote, pm.toneladas_aportadas, pm.toneladas_seco_aportadas,
                    mpe.id AS id_entrada, mpe.numero_volqueta, mpe.fecha_llegada,
                    mpe.peso_llegada_planta, mpe.porcentaje_humedad, mpe.tenor, mpe.total_material_seco,
                    mpe.precio_por_gramo, mpe.precio_total, mpe.excedente_calculado,
                    mpe.costo_volqueta, mpe.costo_cargue, mpe.costo_bascula, mpe.costo_adicional,
                    mpe.total_costos_operativos,
                    mi.nombre AS mina, mn.id AS id_minero, mn.nombre AS minero
             FROM procesamiento_material pm
             JOIN material_planta_entrada mpe ON mpe.id = pm.id_entrada
             LEFT JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN minero mn ON mn.id = mi.id_minero
             WHERE pm.id_material_concentrado IN (${this.marcas(idLotes.length)})
             ORDER BY pm.id_material_concentrado, mpe.fecha_llegada, mpe.numero_volqueta`, idLotes);
        return rows;
    }

    async obtenerAnalisisConcentrado(idLotes: number[]): Promise<any[]> {
        if (!idLotes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT a.id, a.id_material_concentrado AS id_lote, a.numero_analisis,
                    a.au_gr_x_ton, a.ag_gr_x_ton, a.fecha_salida, a.id_laboratorio,
                    p.nombre AS laboratorio
             FROM analisis a LEFT JOIN proveedores p ON p.id = a.id_laboratorio
             WHERE a.id_tipo_analisis = 2 AND a.id_material_concentrado IN (${this.marcas(idLotes.length)})
             ORDER BY a.id_material_concentrado, a.fecha_salida DESC, a.id DESC`, idLotes);
        return rows;
    }

    async obtenerPesoFinalDeViajes(idViajes: number[]): Promise<any[]> {
        if (!idViajes.length) return [];
        const [rows] = await this.db.execute<any[]>(
            `SELECT * FROM peso_final_transfigura WHERE id_viaje IN (${this.marcas(idViajes.length)})
             ORDER BY id_viaje, id DESC`, idViajes);
        return rows;
    }

    async obtenerEntradasDeMinero(idMinero: number, desde?: string, hasta?: string): Promise<any[]> {
        const where: string[] = ['mi.id_minero = ?'];
        const params: any[] = [idMinero];
        if (desde) { where.push('mpe.fecha_llegada >= ?'); params.push(desde); }
        if (hasta) { where.push('mpe.fecha_llegada <= ?'); params.push(hasta); }
        const [rows] = await this.db.execute<any[]>(
            `SELECT mpe.id AS id_entrada, mpe.numero_volqueta, mpe.fecha_llegada,
                    mpe.peso_llegada_planta, mpe.porcentaje_humedad, mpe.tenor, mpe.total_material_seco,
                    mpe.precio_por_gramo, mpe.precio_total, mpe.excedente_calculado,
                    mpe.costo_volqueta, mpe.costo_cargue, mpe.costo_bascula, mpe.costo_adicional,
                    mi.nombre AS mina, mn.nombre AS minero,
                    GROUP_CONCAT(DISTINCT mc.codigo ORDER BY mc.codigo SEPARATOR ', ') AS lotes
             FROM material_planta_entrada mpe
             JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN minero mn ON mn.id = mi.id_minero
             LEFT JOIN procesamiento_material pm ON pm.id_entrada = mpe.id
             LEFT JOIN material_concentrado mc ON mc.id = pm.id_material_concentrado
             WHERE ${where.join(' AND ')} AND mpe.estado <> 'cancelada'
             GROUP BY mpe.id ORDER BY mpe.fecha_llegada, mpe.numero_volqueta`, params);
        return rows;
    }
}
