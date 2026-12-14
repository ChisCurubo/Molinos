import { PoolConnection } from 'mysql2/promise';

// Lado SGS / Transfigura de un viaje (tabla peso_final_transfigura, 1 fila por viaje).
export interface IPesoFinalRepository {
    listar(filtros: { id_viaje?: number }): Promise<any[]>;
    obtenerPorId(id: number, conn?: PoolConnection): Promise<any>;
    obtenerPorViaje(idViaje: number, conn?: PoolConnection): Promise<any>;
    viajeExiste(idViaje: number): Promise<boolean>;
    crear(data: any, conn?: PoolConnection): Promise<number>;
    actualizar(id: number, data: any, conn?: PoolConnection): Promise<void>;
    eliminar(id: number, conn?: PoolConnection): Promise<void>;
}

export interface IPesoFinalService {
    listar(filtros: { id_viaje?: number }): Promise<any[]>;
    obtener(id: number): Promise<any>;
    crear(data: any): Promise<any>;
    actualizar(id: number, data: any): Promise<any>;
    eliminar(id: number): Promise<void>;
}
