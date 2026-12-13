import { RangoFechas } from './informes.repository.interface';

// Gestión financiera (gastos, ingresos, préstamos e impuestos) para la toma de decisiones. SOLO LECTURA.
// "Gasto causado" = cuentas por pagar CREADAS en el rango (obligaciones nuevas, sin importar cuándo se paguen).
// "Gasto pagado"  = dinero real que salió en el rango (misma regla del flujo de caja).
export interface IGestionRepository {
    // ---------- Gastos ----------
    causadoPorCategoria(r: RangoFechas): Promise<any[]>;
    causadoPorCategoriaMes(r: RangoFechas): Promise<any[]>;
    topGastos(r: RangoFechas, limite: number): Promise<any[]>;           // las cuentas por pagar más grandes del rango
    topTercerosGasto(r: RangoFechas, limite: number): Promise<any[]>;    // a quién se le causó más gasto
    gastoDirectoPorTipo(r: RangoFechas): Promise<any[]>;                 // caja menor por tipo de gasto

    // ---------- Ingresos ----------
    ingresosPorCategoriaMes(r: RangoFechas): Promise<any[]>;             // ingresos de tesorería
    ingresosPorCuentaBancaria(r: RangoFechas): Promise<any[]>;
    cobrosPorCategoria(r: RangoFechas): Promise<any[]>;                  // cobros de cuentas por cobrar en dinero real
    cobrosPorMetodo(r: RangoFechas): Promise<any[]>;
    cxcAntiguedad(): Promise<any[]>;                                     // foto de hoy
    cxcMayoresDeudores(limite: number): Promise<any[]>;                  // foto de hoy

    // ---------- Préstamos ----------
    movimientosPrestamoPorMes(r: RangoFechas): Promise<any[]>;           // intereses y abonos de préstamos financieros
    movimientosPrestamoHistorico(): Promise<any[]>;                      // por préstamo: intereses y abonos acumulados
    prestamosEmpleadosDetalle(limite: number): Promise<any[]>;           // préstamos a empleados con su cuenta por cobrar
    prestamosEmpleadosPorMes(r: RangoFechas): Promise<any[]>;
    descuentosNominaPrestamoPorMes(r: RangoFechas): Promise<any[]>;      // lo descontado en nómina por préstamos

    // ---------- Impuestos ----------
    impuestosAplicadosPorMes(r: RangoFechas): Promise<any[]>;            // 4x1000 y similares (cobrados al mover dinero)
    impuestosPorCuentaBancaria(r: RangoFechas): Promise<any[]>;
    retencionesPorMes(r: RangoFechas): Promise<any[]>;                   // retefuente / reteiva practicadas
    retencionesPorConcepto(r: RangoFechas): Promise<any[]>;
    ivaRegistrado(r: RangoFechas): Promise<any>;                         // IVA de compras y alquileres + UVT vigente
}
