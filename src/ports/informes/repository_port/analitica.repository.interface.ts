import { RangoFechas } from './informes.repository.interface';

// Analítica de planta (calidad, rentabilidad, ciclo, laboratorio, trazabilidad). SOLO LECTURA.
export interface IAnaliticaRepository {
    // ---------- Trazabilidad de un lote ----------
    viajesDeLote(idLote: number): Promise<any[]>;      // líneas de viaje del lote con estado y fecha del viaje
    tiemposLote(idLote: number): Promise<any>;         // primera/última llegada de sus entradas, fechas del lote y primer viaje

    // ---------- Calidad por mina y minero ----------
    calidadKpis(r: RangoFechas): Promise<any>;
    calidadPorMina(r: RangoFechas, limite: number): Promise<any[]>;
    calidadPorMinero(r: RangoFechas, limite: number): Promise<any[]>;
    tenorMensualPorMina(r: RangoFechas, idMinas: number[]): Promise<any[]>;
    distribucionHumedad(r: RangoFechas): Promise<any[]>;

    // ---------- Rentabilidad por mina ----------
    rentabilidadKpis(r: RangoFechas): Promise<any>;
    rentabilidadPorMes(r: RangoFechas): Promise<any[]>;
    rentabilidadPorMina(r: RangoFechas, limite: number): Promise<any[]>;

    // ---------- Tiempo de ciclo (un registro por lote del rango) ----------
    cicloLotes(r: RangoFechas): Promise<any[]>;

    // ---------- Laboratorio ----------
    coberturaEntradas(r: RangoFechas): Promise<any>;
    coberturaLotes(r: RangoFechas): Promise<any>;
    analisisSinLaboratorio(r: RangoFechas): Promise<any>;
    brechaKpis(r: RangoFechas): Promise<any>;
    brechaPorMes(r: RangoFechas): Promise<any[]>;
    brechaPorMina(r: RangoFechas, limite: number): Promise<any[]>;
    brechaTopEntradas(r: RangoFechas, limite: number): Promise<any[]>;
    reanalisis(r: RangoFechas): Promise<any>;
    demoraLaboratorio(r: RangoFechas): Promise<any>;
}
