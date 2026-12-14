import { Writable } from 'stream';
import { FiltrosReporte } from './reporte.interface';

// Plantillas Excel generadas en el backend (costeo anual + reporte de viaje). Solo lectura.

// Un archivo listo para escribir: los datos ya se consultaron, así que cualquier error
// (validación, BD) ocurre ANTES de enviar cabeceras y sale con el cuerpo estándar de error.
export interface ArchivoExcel {
    nombre: string;                              // p. ej. "REPORTE VIAJE 15-1+15-7.xlsx"
    escribir: (salida: Writable) => Promise<void>;
}

export interface OpcionesCosteoAnual {
    anio: number;
    // 'despachados' (default): solo viajes con estado 'despachado' (los que ya salieron con mula).
    // 'todos': también los 'almacenado' (armados pero sin despachar).
    viajes?: 'despachados' | 'todos';
}

export interface IPlantillaRepository {
    // Volquetas que aportaron a lotes despachados en viajes, llegadas en el año. 1 sola consulta con JOIN.
    obtenerVolquetasCosteo(anio: number, soloDespachados: boolean): Promise<any[]>;
    // Material crudo en planta con saldo seco disponible.
    obtenerInventarioCrudo(): Promise<any[]>;
    // Concentrado en canoa o parcialmente enviado con toneladas disponibles (tenor del último análisis tipo Concentrado).
    obtenerInventarioConcentrado(): Promise<any[]>;
}

export interface IPlantillaService {
    costeoAnual(opciones: OpcionesCosteoAnual): Promise<ArchivoExcel>;
    // Mismo servicio que GET /reportes/viajes?detallado=1: la pantalla y el Excel nunca difieren.
    reporteViajesExcel(filtros: FiltrosReporte): Promise<ArchivoExcel>;
}
