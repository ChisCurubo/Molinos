import { IPesoFinalRepository, IPesoFinalService } from '../../ports/material/peso_final.interface';
import { AppError } from '../../errors/app-error';

const NUMERICOS = [
    'peso_neto', 'peso_seco', 'infopath_au', 'infopath_ag',
    'tenor_inicial_sgs_au', 'tenor_inicial_sgs_ag', 'tenor_inicial_sgs_cu',
    'tenor_final_peru_au', 'tenor_final_peru_ag', 'arsenico_final_peru'
];

// Lado SGS / Transfigura de un viaje: una fila por viaje (regla de la app, la tabla no la fuerza).
export class PesoFinalService implements IPesoFinalService {
    constructor(private repo: IPesoFinalRepository) {}

    private validar(data: any): void {
        for (const c of NUMERICOS) {
            if (data[c] === undefined || data[c] === null || data[c] === '') continue;
            const n = Number(data[c]);
            if (!Number.isFinite(n) || n < 0) throw AppError.validacion(`${c} debe ser un número >= 0`);
            data[c] = n;
        }
    }

    async listar(filtros: { id_viaje?: number }): Promise<any[]> {
        return this.repo.listar(filtros);
    }

    async obtener(id: number): Promise<any> {
        const r = await this.repo.obtenerPorId(id);
        if (!r) throw AppError.noEncontrado('Registro de peso final no encontrado');
        return r;
    }

    async crear(data: any): Promise<any> {
        const idViaje = Number(data.id_viaje);
        if (!idViaje) throw AppError.validacion('id_viaje es obligatorio');
        if (!data.fecha) throw AppError.validacion('fecha es obligatoria');
        this.validar(data);
        if (!(await this.repo.viajeExiste(idViaje))) throw AppError.referenciaInvalida('El viaje no existe');
        if (await this.repo.obtenerPorViaje(idViaje)) {
            throw AppError.duplicado('Ese viaje ya tiene su registro de peso final; edítalo con PUT');
        }
        const id = await this.repo.crear({ ...data, id_viaje: idViaje });
        return this.obtener(id);
    }

    async actualizar(id: number, data: any): Promise<any> {
        await this.obtener(id);
        this.validar(data);
        await this.repo.actualizar(id, data);
        return this.obtener(id);
    }

    async eliminar(id: number): Promise<void> {
        await this.obtener(id);
        await this.repo.eliminar(id);
    }
}
