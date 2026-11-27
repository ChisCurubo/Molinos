import { Pool } from 'mysql2/promise';
import { IPlantillaRepository } from '../../ports/material/plantilla.interface';

// Solo lectura. Una consulta por conjunto de datos, con JOIN: cero N+1 por volqueta.
export class PlantillaRepository implements IPlantillaRepository {
    constructor(private db: Pool) {}

    async obtenerVolquetasCosteo(anio: number, soloDespachados: boolean): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(
            `SELECT mpe.id AS id_entrada, mpe.numero_volqueta, mpe.fecha_llegada,
                    mpe.peso_llegada_planta, mpe.porcentaje_humedad, mpe.tenor, mpe.total_material_seco,
                    mpe.precio_por_gramo, mpe.precio_por_tonelada, mpe.precio_total, mpe.excedente_calculado,
                    mpe.costo_volqueta, mpe.costo_cargue, mpe.costo_bascula,
                    mi.nombre AS mina, mn.nombre AS minero, mn.alias AS minero_alias,
                    GROUP_CONCAT(DISTINCT v.numero_viaje ORDER BY v.fecha, v.id SEPARATOR ', ') AS viajes
             FROM material_planta_entrada mpe
             JOIN procesamiento_material pm ON pm.id_entrada = mpe.id
             JOIN viaje_material vm ON vm.id_material_concentrado = pm.id_material_concentrado
             JOIN viaje v ON v.id = vm.id_viaje ${soloDespachados ? "AND v.estado = 'despachado'" : ''}
             LEFT JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN minero mn ON mn.id = mi.id_minero
             WHERE mpe.fecha_llegada >= ? AND mpe.fecha_llegada < ? AND mpe.estado <> 'cancelada'
             GROUP BY mpe.id
             ORDER BY mpe.fecha_llegada, mpe.numero_volqueta, mpe.id`,
            [`${anio}-01-01`, `${anio + 1}-01-01`]);
        return rows;
    }

    async obtenerInventarioCrudo(): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(
            `SELECT mpe.id AS id_entrada, mpe.numero_volqueta, mpe.fecha_llegada, mpe.peso_llegada_planta,
                    mpe.porcentaje_humedad, mpe.tenor, mi.nombre AS mina,
                    ROUND(mpe.total_material_seco - COALESCE(pr.ya_procesado_seco, 0), 4) AS disponible_seco
             FROM material_planta_entrada mpe
             LEFT JOIN mina mi ON mi.id = mpe.id_mina
             LEFT JOIN (SELECT id_entrada, SUM(toneladas_seco_aportadas) AS ya_procesado_seco
                        FROM procesamiento_material GROUP BY id_entrada) pr ON pr.id_entrada = mpe.id
             WHERE mpe.estado <> 'cancelada' AND mpe.total_material_seco > 0
               AND (mpe.total_material_seco - COALESCE(pr.ya_procesado_seco, 0)) > 0.0001
             ORDER BY mpe.fecha_llegada, mpe.numero_volqueta, mpe.id`);
        return rows;
    }

    async obtenerInventarioConcentrado(): Promise<any[]> {
        const [rows] = await this.db.execute<any[]>(
            `SELECT mc.id, mc.codigo, mc.estado, mc.ubicacion_canoa, mc.fecha_inicio,
                    mc.toneladas_seco, mc.toneladas_disponibles,
                    (SELECT a.au_gr_x_ton FROM analisis a
                      WHERE a.id_material_concentrado = mc.id AND a.id_tipo_analisis = 2
                      ORDER BY a.fecha_salida DESC, a.id DESC LIMIT 1) AS tenor_au
             FROM material_concentrado mc
             WHERE mc.estado IN ('en_canoa', 'parcialmente_enviado') AND mc.toneladas_disponibles > 0
             ORDER BY mc.fecha_fin, mc.id`);
        return rows;
    }
}
