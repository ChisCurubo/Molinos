import { Pool, PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
import { FiltrosIngresoTesoreria, IIngresoTesoreriaRepository } from '../../ports/pagos/repository_port/ingreso_tesoreria.repository.interface';
import { CategoriaIngresoSQL, IngresoTesoreriaSQL } from '../../models/pagos/sql/ingreso_tesoreria.sql';

import { ident } from '../../helpers/sql.helper';
import { AppError } from '../../errors/app-error';
export class IngresoTesoreriaRepository implements IIngresoTesoreriaRepository {
    constructor(private db: Pool) {}

    private conn(c?: PoolConnection): Pool | PoolConnection { return c || this.db; }

    async resolverCategoriaPorNombre(nombre: string, conn?: PoolConnection): Promise<number> {
        const [rows] = await this.conn(conn).execute<RowDataPacket[]>(
            `SELECT id FROM Categorias_Ingreso WHERE nombre = ? LIMIT 1`, [nombre]
        );
        if (!rows.length) throw AppError.http(500, `No existe la categoría '${nombre}' en Categorias_Ingreso`);
        return Number(rows[0].id);
    }

    async crear(data: { id_categoria: number; concepto: string; valor: number; fecha: string; id_prestamo_fin?: number | null; comprobante_url?: string; id_cuenta_bancaria?: number | null }, conn?: PoolConnection): Promise<number> {
        const [result] = await this.conn(conn).execute<ResultSetHeader>(
            `INSERT INTO Ingresos_Tesoreria (id_categoria, concepto, valor, fecha, id_prestamo_fin, comprobante_url, id_cuenta_bancaria)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [data.id_categoria, data.concepto, data.valor, data.fecha, data.id_prestamo_fin ?? null, data.comprobante_url ?? null, data.id_cuenta_bancaria ?? null]
        );
        return result.insertId;
    }

    /** true si la cuenta bancaria existe y está activa (a dónde entra el dinero). */
    async cuentaBancariaActiva(id: number): Promise<boolean> {
        const [rows] = await this.db.execute<RowDataPacket[]>(`SELECT 1 FROM Cuentas_Bancarias WHERE id = ? AND activa = 1`, [id]);
        return rows.length > 0;
    }

    async obtenerPorId(id: number): Promise<any | null> {
        const [rows] = await this.db.execute<RowDataPacket[]>(
            `SELECT it.*, cat.nombre AS categoria
             FROM Ingresos_Tesoreria it
             JOIN Categorias_Ingreso cat ON cat.id = it.id_categoria
             WHERE it.id = ?`, [id]
        );
        return rows.length ? rows[0] : null;
    }

    async listar(filtros: FiltrosIngresoTesoreria): Promise<any[]> {
        const where: string[] = [];
        const params: any[] = [];
        if (filtros.id_categoria) { where.push('it.id_categoria = ?'); params.push(filtros.id_categoria); }
        if (filtros.id_cuenta_bancaria) { where.push('it.id_cuenta_bancaria = ?'); params.push(filtros.id_cuenta_bancaria); }
        if (filtros.desde) { where.push('it.fecha >= ?'); params.push(filtros.desde); }
        if (filtros.hasta) { where.push('it.fecha <= ?'); params.push(filtros.hasta); }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const [rows] = await this.db.execute<RowDataPacket[]>(
            `SELECT it.*, cat.nombre AS categoria, cb.nombre AS cuenta_bancaria
             FROM Ingresos_Tesoreria it
             JOIN Categorias_Ingreso cat ON cat.id = it.id_categoria
             LEFT JOIN Cuentas_Bancarias cb ON cb.id = it.id_cuenta_bancaria
             ${whereSql}
             ORDER BY it.fecha DESC, it.id DESC`,
            params
        );
        return rows;
    }

    async actualizar(id: number, data: Partial<IngresoTesoreriaSQL>): Promise<boolean> {
        const fields: string[] = [];
        const values: any[] = [];
        for (const [key, value] of Object.entries(data)) {
            if (value !== undefined && key !== 'id') { fields.push(`${ident(key)} = ?`); values.push(value); }
        }
        if (fields.length === 0) return false;
        values.push(id);
        const [result] = await this.db.execute<ResultSetHeader>(
            `UPDATE Ingresos_Tesoreria SET ${fields.join(', ')} WHERE id = ?`, values
        );
        return result.affectedRows > 0;
    }

    async eliminar(id: number): Promise<boolean> {
        const [result] = await this.db.execute<ResultSetHeader>(`DELETE FROM Ingresos_Tesoreria WHERE id = ?`, [id]);
        return result.affectedRows > 0;
    }

    async listarCategorias(): Promise<CategoriaIngresoSQL[]> {
        const [rows] = await this.db.execute<RowDataPacket[]>(
            `SELECT id, nombre, descripcion FROM Categorias_Ingreso ORDER BY nombre`
        );
        return rows as CategoriaIngresoSQL[];
    }
}
