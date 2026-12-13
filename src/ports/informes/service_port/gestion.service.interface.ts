import { RangoFechas } from '../repository_port/informes.repository.interface';

export interface IGestionService {
    dashboardGastos(r: RangoFechas): Promise<any>;      // gastos por sección y categoría, % del total, tendencia y comparación con el periodo anterior
    dashboardIngresos(r: RangoFechas): Promise<any>;    // de dónde entra el dinero: aportes, préstamos recibidos, cobros, ventas
    dashboardPrestamos(r: RangoFechas): Promise<any>;   // préstamos financieros (deuda) y préstamos a empleados (por cobrar)
    dashboardImpuestos(r: RangoFechas): Promise<any>;   // 4x1000, retenciones, IVA y su peso sobre el gasto
    resumenFinanciero(r: RangoFechas): Promise<any>;    // tablero ejecutivo: lo principal de todo, con variación contra el periodo anterior
}
