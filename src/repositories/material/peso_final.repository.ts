import { Pool, PoolConnection, ResultSetHeader } from 'mysql2/promise';
import { IPesoFinalRepository } from '../../ports/material/peso_final.interface';

// CRUD de `peso_final_transfigura`. Lista blanca de columnas: nunca se arma SQL con claves del cliente.
const CAMPOS = [
    'fecha', 'peso_neto', 'peso_seco', 'infopath_au', 'infopath_ag',
    'tenor_inicial_sgs_au', 'tenor_inicial_sgs_ag', 'tenor_inicial_sgs_cu',
    'tenor_final_peru_au', 'tenor_final_peru_ag', 'arsenico_final_peru'
] as const;

export class PesoFinalRepository implements IPesoFinalRepository {
    constructor(private db: Pool) {}

    private getConn(tx?: PoolConnection): PoolConnection | Pool { return tx || this.db; }

    async listar(filtros: { id_viaje?: number }): Promise<any[]> {
        const where: string[] = [];
        const params: any[] = [];
        if (filtros.id_viaje) { where.push('p.id_viaje = ?'); params.push(filtros.id_viaje); }
        const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const [rows] = await this.db.execute<any[]>(
            `SELECT p.*, v.numero_viaje FROM peso_final_transfigura p
             JOIN viaje v ON v.id = p.id_viaje ${clause} ORDER BY p.fecha DESC, p.id DESC`, params);
        return rows;
    }

    async obtenerPorId(id: number, conn?: PoolConnection): Promise<any> {
        const [rows] = await this.getConn(conn).execute<any[]>(
            `SELECT p.*, v.numero_viaje FROM peso_final_transfigura p
             JOIN viaje v ON v.id = p.id_viaje WHERE p.id = ?`, [id]);
        return rows[0] ?? null;
    }

    async obtenerPorViaje(idViaje: number, conn?: PoolConnection): Promise<any> {
        const [rows] = await this.getConn(conn).execute<any[]>(
            `SELECT * FROM peso_final_transfigura WHERE id_viaje = ? ORDER BY id DESC LIMIT 1`, [idViaje]);
        return rows[0] ?? null;
    }

    async viajeExiste(idViaje: number): Promise<boolean> {
        const [rows] = await this.db.execute<any[]>(`SELECT id FROM viaje WHERE id = ?`, [idViaje]);
        return rows.length > 0;
    }

    async crear(data: any, conn?: PoolConnection): Promise<number> {
        const cols = ['id_viaje', ...CAMPOS.filter(c => data[c] !== undefined)];
        const vals = cols.map(c => data[c] ?? null);
        const [r] = await this.getConn(conn).execute<ResultSetHeader>(
            `INSERT INTO peso_final_transfigura (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, vals);
        return r.insertId;
    }

    async actualizar(id: number, data: any, conn?: PoolConnection): Promise<void> {
        const cols = CAMPOS.filter(c => data[c] !== undefined);
        if (cols.length === 0) return;
        await this.getConn(conn).execute(
            `UPDATE peso_final_transfigura SET ${cols.map(c => `${c} = ?`).join(', ')} WHERE id = ?`,
            [...cols.map(c => data[c] ?? null), id]);
    }

    async eliminar(id: number, conn?: PoolConnection): Promise<void> {
        await this.getConn(conn).execute(`DELETE FROM peso_final_transfigura WHERE id = ?`, [id]);
    }
}
