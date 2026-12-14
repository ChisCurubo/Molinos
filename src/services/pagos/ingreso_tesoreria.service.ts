import { IIngresoTesoreriaRepository, FiltrosIngresoTesoreria } from '../../ports/pagos/repository_port/ingreso_tesoreria.repository.interface';
import { IIngresoTesoreriaService } from '../../ports/pagos/service_port/ingreso_tesoreria.service.interface';
import { CategoriaIngresoSQL, IngresoTesoreriaSQL } from '../../models/pagos/sql/ingreso_tesoreria.sql';
import { AppError } from '../../errors/app-error';

const err = (msg: string, status = 400, code?: string): AppError => AppError.http(status, msg, code ?? (status === 400 ? 'BUSINESS_RULE' : undefined));

/**
 * Ingresos de tesorería: todo el dinero que entra realmente a la empresa (distinto de
 * Deposito, que es solo caja menor de planta). Un desembolso de Préstamo_Financiero
 * genera el suyo automáticamente (ver PrestamoFinancieroService.create) — este CRUD es
 * para los demás ingresos (aportes de socio, ventas, cobros manuales, etc.).
 */
export class IngresoTesoreriaService implements IIngresoTesoreriaService {
    constructor(private repo: IIngresoTesoreriaRepository) {}

    async registrar(data: { id_categoria: number; concepto: string; valor: number; fecha?: string; comprobante_url?: string; id_cuenta_bancaria?: number }): Promise<IngresoTesoreriaSQL> {
        if (!data.id_categoria) throw err('id_categoria es requerido');
        if (!(Number(data.valor) > 0)) throw err('El valor del ingreso debe ser mayor a 0');
        const concepto = (data.concepto || '').trim();
        if (!concepto) throw err('El concepto es requerido');

        const fecha = data.fecha || new Date().toISOString().slice(0, 10);
        const idCuenta = await this.validarCuenta(data.id_cuenta_bancaria);
        const id = await this.repo.crear({ id_categoria: data.id_categoria, concepto, valor: data.valor, fecha, comprobante_url: data.comprobante_url, id_cuenta_bancaria: idCuenta });
        const creado = await this.repo.obtenerPorId(id);
        return creado!;
    }

    // La cuenta es opcional (hay ingresos históricos sin ella), pero si viene debe existir y estar activa.
    private async validarCuenta(raw: any): Promise<number | null> {
        if (raw === undefined || raw === null || raw === '') return null;
        const id = Number(raw);
        if (!Number.isInteger(id) || id <= 0) throw err('id_cuenta_bancaria inválido');
        if (!(await this.repo.cuentaBancariaActiva(id))) throw err('La cuenta bancaria no existe o está inactiva', 409);
        return id;
    }

    async obtenerPorId(id: number): Promise<IngresoTesoreriaSQL | null> {
        return this.repo.obtenerPorId(id);
    }

    async listar(filtros: FiltrosIngresoTesoreria): Promise<IngresoTesoreriaSQL[]> {
        return this.repo.listar(filtros);
    }

    async actualizar(id: number, data: Partial<IngresoTesoreriaSQL>): Promise<IngresoTesoreriaSQL | null> {
        const existe = await this.repo.obtenerPorId(id);
        if (!existe) throw err('Ingreso no encontrado', 404);
        if (existe.id_prestamo_fin) throw err('Este ingreso viene de un préstamo financiero; edítalo desde ese módulo', 409);
        // Solo estos campos se pueden editar: el body no decide qué columnas se tocan (p. ej. id_prestamo_fin).
        const cambios: any = {};
        for (const k of ['id_categoria', 'concepto', 'valor', 'fecha', 'comprobante_url'] as const) {
            if ((data as any)[k] !== undefined) cambios[k] = (data as any)[k];
        }
        if ((data as any).id_cuenta_bancaria !== undefined) cambios.id_cuenta_bancaria = await this.validarCuenta((data as any).id_cuenta_bancaria);
        if (cambios.valor !== undefined && !(Number(cambios.valor) > 0)) throw err('El valor del ingreso debe ser mayor a 0');
        await this.repo.actualizar(id, cambios);
        return this.repo.obtenerPorId(id);
    }

    async eliminar(id: number): Promise<boolean> {
        const existe = await this.repo.obtenerPorId(id);
        if (!existe) throw err('Ingreso no encontrado', 404);
        if (existe.id_prestamo_fin) throw err('Este ingreso viene de un préstamo financiero y no se puede eliminar aquí', 409);
        return this.repo.eliminar(id);
    }

    async listarCategorias(): Promise<CategoriaIngresoSQL[]> {
        return this.repo.listarCategorias();
    }
}
