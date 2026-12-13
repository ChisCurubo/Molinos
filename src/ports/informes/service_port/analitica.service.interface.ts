import { RangoFechas } from '../repository_port/informes.repository.interface';

export interface IAnaliticaService {
    trazabilidadLote(idLote: number): Promise<any>;          // recorrido de un lote: entradas → lote → concentrado → viaje, con merma y tiempos
    dashboardViajes(r: RangoFechas): Promise<any>;           // cumplimiento: lo comprado vs lo vendido por viaje (merma, recuperación, planta vs SGS)
    dashboardCalidad(r: RangoFechas): Promise<any>;          // tenor, humedad y consistencia por mina y minero
    dashboardRentabilidad(r: RangoFechas): Promise<any>;     // costos y excedente por mina
    dashboardCiclo(r: RangoFechas): Promise<any>;            // días entre llegada, lote y viaje
    dashboardLaboratorio(r: RangoFechas): Promise<any>;      // cobertura de análisis y brecha tenor pagado vs analizado
}
