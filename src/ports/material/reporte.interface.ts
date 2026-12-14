// Reporte de Viaje (INF + COSTEO + DETALLADOS). Solo lectura: no escribe en la BD.

export type ModoMaquila = 'proporcional' | 'guardada';

export interface FiltrosReporte {
    ids?: number[];
    desde?: string;
    hasta?: string;
    id_minero?: number;      // solo viajes donde aportó ese minero; todo se recorta a su parte de cada lote
    maquila?: ModoMaquila;   // 'proporcional' (default): maquila_total_lote / (vendido+queda) × vendido
    detallado?: boolean;     // incluir el bloque DETALLADO por lote en el consolidado
}

export interface IReporteRepository {
    listarViajes(f: { ids?: number[]; desde?: string; hasta?: string; id_minero?: number }): Promise<any[]>;
    // Líneas de los viajes pedidos, con los datos de su lote.
    obtenerLineasDeViajes(idViajes: number[]): Promise<any[]>;
    // TODAS las líneas de los lotes (en cualquier viaje): para calcular lo vendido y el reparto.
    obtenerLineasDeLotes(idLotes: number[]): Promise<any[]>;
    obtenerLotes(idLotes: number[]): Promise<any[]>;
    // Volquetas (entradas) que aportaron a los lotes, con todos sus campos de costo.
    obtenerAportesDeLotes(idLotes: number[]): Promise<any[]>;
    // Análisis tipo Concentrado de los lotes (con laboratorio), más reciente primero.
    obtenerAnalisisConcentrado(idLotes: number[]): Promise<any[]>;
    obtenerPesoFinalDeViajes(idViajes: number[]): Promise<any[]>;
    // Volquetas de un minero en un rango, con el/los lotes en que se procesaron.
    obtenerEntradasDeMinero(idMinero: number, desde?: string, hasta?: string): Promise<any[]>;
}

export interface IReporteService {
    reporteViaje(id: number, f?: FiltrosReporte): Promise<any>;
    reporteViajes(f: FiltrosReporte): Promise<any>;
    detalladoLote(idLote: number): Promise<any>;
    detalladoMinero(idMinero: number, desde?: string, hasta?: string): Promise<any>;
}
