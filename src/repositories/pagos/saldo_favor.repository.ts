import { PoolConnection, RowDataPacket } from 'mysql2/promise';

/**
 * Motor común para CONSUMIR el crédito de un tercero (Saldo_A_Favor: sobrepagos y anticipos) contra sus cuentas.
 * Todo corre en la transacción del llamador (`conn`). Un consumo es un Abonos_CxP con metodo_pago='saldo_a_favor',
 * sin comprobante ni 4x1000 (no sale plata del banco). Si el crédito viene de un anticipo, además se sube
 * Anticipos_Terceros.monto_usado y se deja una fila en Historial_Descuentos_Anticipos.
 */

export type Tercero = 'minero' | 'dueno' | 'proveedor';
// Mapa cerrado: el nombre de columna nunca viene del cliente.
const COL: Record<Tercero, string> = { minero: 'id_minero', dueno: 'id_dueno_volqueta', proveedor: 'id_proveedor' };

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Sube `monto_aplicado` del crédito (o lo baja si `monto` es negativo) y recalcula su estado. */
export async function aplicarACredito(conn: PoolConnection, idSaf: number, monto: number): Promise<void> {
    await conn.execute(
        `UPDATE Saldo_A_Favor
            SET monto_aplicado = monto_aplicado + ?,
                estado = CASE WHEN monto_aplicado + ? >= monto_original THEN 'agotado'
                              WHEN monto_aplicado + ? > 0 THEN 'parcial' ELSE 'disponible' END
          WHERE id = ?`,
        [monto, monto, monto, idSaf]
    );
}

/** Si el crédito es espejo de un anticipo, registra el descuento (monto_usado + historial). */
export async function registrarConsumoAnticipo(
    conn: PoolConnection, idSaf: number, idAbono: number, monto: number, fecha: string
): Promise<void> {
    const [rows] = await conn.execute<RowDataPacket[]>(`SELECT id_anticipo FROM Saldo_A_Favor WHERE id = ?`, [idSaf]);
    const idAnticipo = rows[0]?.id_anticipo;
    if (!idAnticipo) return; // sobrepago normal: no hay anticipo que actualizar
    await conn.execute(
        `UPDATE Anticipos_Terceros
            SET monto_usado = monto_usado + ?,
                estado = CASE WHEN monto_usado + ? >= monto_inicial THEN 'agotado' ELSE 'disponible' END
          WHERE id = ?`,
        [monto, monto, idAnticipo]
    );
    await conn.execute(
        `INSERT INTO Historial_Descuentos_Anticipos (id_anticipo, id_abono_cxp, fecha, monto_descontado, nota)
         VALUES (?, ?, ?, ?, 'Descuento por abono con saldo a favor')`,
        [idAnticipo, idAbono, fecha, monto]
    );
}

/**
 * Deshace un consumo ANTES de borrar el abono: devuelve el crédito, devuelve el monto al anticipo y borra su
 * historial (que tiene FK al abono). Sirve para cualquier abono; si no era un consumo no hace nada.
 */
export async function revertirConsumoCredito(conn: PoolConnection, abono: any): Promise<void> {
    if (abono.metodo_pago !== 'saldo_a_favor' || !abono.id_saldo_favor) return;
    const valor = r2(Number(abono.valor));
    await aplicarACredito(conn, Number(abono.id_saldo_favor), -valor);
    const [hist] = await conn.execute<RowDataPacket[]>(
        `SELECT id, id_anticipo, monto_descontado FROM Historial_Descuentos_Anticipos WHERE id_abono_cxp = ?`, [abono.id]
    );
    for (const h of hist) {
        await conn.execute(
            `UPDATE Anticipos_Terceros SET monto_usado = GREATEST(monto_usado - ?, 0),
                    estado = IF(estado = 'agotado', 'disponible', estado) WHERE id = ?`,
            [h.monto_descontado, h.id_anticipo]
        );
        await conn.execute(`DELETE FROM Historial_Descuentos_Anticipos WHERE id = ?`, [h.id]);
    }
}

/**
 * Consume el crédito del tercero contra una lista de cuentas (la más vieja primero, el crédito más viejo primero)
 * hasta `tope`. `insertarAbono` es el del repositorio del módulo (devuelve el id del abono).
 * Devuelve lo aplicado en total y por cuenta; el llamador recalcula cada cuenta y su efecto propio.
 */
export async function consumirCreditoEnCascada(
    conn: PoolConnection,
    p: {
        tercero: Tercero; idTercero: number; cuentas: { id: number; saldo: number }[];
        tope?: number; fecha: string; observaciones?: string;
        insertarAbono: (a: any) => Promise<number>;
    }
): Promise<{ total: number; porCuenta: { id_cuenta: number; aplicado: number }[] }> {
    // FOR UPDATE: dos abonos simultáneos no pueden gastar el mismo crédito.
    const [creditos] = await conn.execute<RowDataPacket[]>(
        `SELECT id, saldo_disponible FROM Saldo_A_Favor
          WHERE ${COL[p.tercero]} = ? AND estado IN ('disponible','parcial') AND saldo_disponible > 0
          ORDER BY fecha, id FOR UPDATE`,
        [p.idTercero]
    );
    const disp = creditos.map(c => ({ id: Number(c.id), resto: r2(Number(c.saldo_disponible)) }));
    let topeRestante = p.tope ?? Number.MAX_SAFE_INTEGER;
    let total = 0;
    const porCuenta: { id_cuenta: number; aplicado: number }[] = [];

    for (const cta of p.cuentas) {
        if (topeRestante <= 0) break;
        let necesita = r2(Math.min(topeRestante, cta.saldo));
        let aplicadoCta = 0;
        for (const c of disp) {
            if (necesita <= 0) break;
            const take = r2(Math.min(necesita, c.resto));
            if (take <= 0) continue;
            const idAbono = await p.insertarAbono({
                id_cuenta_pagar: cta.id, fecha_abono: p.fecha, valor: take,
                metodo_pago: 'saldo_a_favor', id_saldo_favor: c.id,
                comprobante_url: null, observaciones: p.observaciones ?? 'Descuento de saldo a favor'
            });
            await aplicarACredito(conn, c.id, take);
            await registrarConsumoAnticipo(conn, c.id, idAbono, take, p.fecha);
            c.resto = r2(c.resto - take);
            necesita = r2(necesita - take);
            aplicadoCta = r2(aplicadoCta + take);
        }
        if (aplicadoCta > 0) {
            porCuenta.push({ id_cuenta: cta.id, aplicado: aplicadoCta });
            topeRestante = r2(topeRestante - aplicadoCta);
            total = r2(total + aplicadoCta);
        }
    }
    return { total, porCuenta };
}
