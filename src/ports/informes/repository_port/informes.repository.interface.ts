// Informes / dashboards. SOLO LECTURA: agrega datos que ya existen, no escribe en la BD.

export interface RangoFechas {
    desde: string;   // AAAA-MM-DD
    hasta: string;   // AAAA-MM-DD
}

export type ConceptoPago = 'material' | 'flete' | 'agua';

export interface IInformesRepository {
    // ---------- Material y viajes (fecha de referencia: fecha_llegada / viaje.fecha) ----------
    kpisEntradas(r: RangoFechas): Promise<any>;
    entradasPorMes(r: RangoFechas): Promise<any[]>;
    topMinas(r: RangoFechas, limite: number): Promise<any[]>;
    topMineros(r: RangoFechas, limite: number): Promise<any[]>;
    entradasPorTipoMaterial(r: RangoFechas): Promise<any[]>;
    entradasPorZona(r: RangoFechas): Promise<any[]>;
    distribucionTenor(r: RangoFechas): Promise<any[]>;
    entradasPorEstado(r: RangoFechas): Promise<any[]>;
    inventarioLotesPorEstado(): Promise<any[]>;          // foto de hoy, sin rango
    viajesPorEstado(r: RangoFechas): Promise<any[]>;
    viajesPorMes(r: RangoFechas): Promise<any[]>;
    ultimosViajes(r: RangoFechas, limite: number): Promise<any[]>;
    contarEntradasSinTenor(r: RangoFechas): Promise<number>;
    contarEntradasPendientesViejas(dias: number): Promise<number>;

    // ---------- Pagado vs sin pagar (usa las vistas v_estado_pago_material / _flete / v_estado_agua) ----------
    pagosPorEstado(c: ConceptoPago, r: RangoFechas): Promise<any[]>;
    pagosPorMes(c: ConceptoPago, r: RangoFechas): Promise<any[]>;
    saldoPorTercero(c: ConceptoPago, r: RangoFechas, limite: number): Promise<any[]>;
    contarEntradasSinCuentaPorPagar(r: RangoFechas): Promise<number>;

    // ---------- Embudo: material recibido → lote → concentrado → viaje ----------
    embudoMaterialCrudo(r: RangoFechas): Promise<any>;           // recibido / procesado / sin procesar (ton secas) del rango
    antiguedadSinProcesar(): Promise<any[]>;                     // foto de hoy: ton secas sin procesar por antigüedad
    concentradoEnViajes(r: RangoFechas): Promise<any>;           // concentrado de los lotes del rango: despachado / en viaje armado

    // ---------- Procesamiento y análisis (fecha de referencia: fecha_fin o fecha_inicio del lote; fecha_salida del análisis) ----------
    kpisLotes(r: RangoFechas): Promise<any>;
    lotesPorEstado(): Promise<any[]>;                    // foto de hoy, sin rango
    lotesPorMes(r: RangoFechas): Promise<any[]>;
    procesosUsados(r: RangoFechas): Promise<any>;
    lotesRecientes(r: RangoFechas, limite: number): Promise<any[]>;
    analisisPorTipo(r: RangoFechas): Promise<any[]>;
    analisisPorMes(r: RangoFechas): Promise<any[]>;
    analisisPorLaboratorio(r: RangoFechas): Promise<any[]>;
    analisisPendientesDePago(): Promise<any>;            // foto de hoy, sin rango
    contarLotesEnProcesoViejos(dias: number): Promise<number>;
}
