import { RangoFechas } from './informes.repository.interface';

// Finanzas: dashboards de Pagos (tesorería) y Nómina. SOLO LECTURA.
// "Dinero real" = misma regla del flujo de caja (/pagos/vistas/flujo-caja): se excluyen las compensaciones internas
// (saldo_a_favor, descuento_nomina, descuento_flete), que netean una deuda contra otra y no mueven caja.
export interface IFinanzasRepository {
    // ---------- Pagos: foto de hoy (no dependen del rango) ----------
    cxpResumenHoy(): Promise<any>;                         // cuentas por pagar vigentes: valor, pagado, saldo
    saldoPorCategoria(): Promise<any[]>;                   // saldo pendiente por categoría de CxP
    antiguedadSaldos(): Promise<any[]>;                    // saldo pendiente por antigüedad de vencimiento
    mayoresAcreedores(limite: number): Promise<any[]>;     // a quién se le debe más
    proximosVencimientos(limite: number): Promise<any[]>;  // CxP con fecha límite (vencidas primero)
    cxpSinFechaLimite(): Promise<any>;                     // cuentas con saldo pero sin fecha límite
    cxcResumenHoy(): Promise<any>;                         // cuentas por cobrar vigentes
    prestamosFinancieros(): Promise<any[]>;
    saldosAFavorHoy(): Promise<any>;
    anticiposHoy(): Promise<any>;

    // ---------- Pagos: dentro del rango ----------
    cxpCreadasEnRango(r: RangoFechas): Promise<any>;
    abonosPorMetodo(r: RangoFechas): Promise<any[]>;       // todos los métodos (el service marca cuáles son dinero real)
    ingresosTesoreriaPorMes(r: RangoFechas): Promise<any[]>;
    cobrosCxcPorMes(r: RangoFechas): Promise<any[]>;       // solo métodos de dinero real
    gastosCxpPorMes(r: RangoFechas): Promise<any[]>;       // solo métodos de dinero real
    flujoAcumuladoAntesDe(fecha: string): Promise<any>;    // ingresos y gastos reales históricos anteriores a `fecha`
    gastosPorCategoria(r: RangoFechas): Promise<any[]>;
    ingresosPorCategoria(r: RangoFechas): Promise<any[]>;
    gastosPorCuentaBancaria(r: RangoFechas): Promise<any[]>;

    // ---------- Nómina (el periodo de una liquidación es su quincena: día 1 o 16 del mes) ----------
    nominaKpis(r: RangoFechas): Promise<any>;
    nominaPorQuincena(r: RangoFechas): Promise<any[]>;
    nominaPorTipoPago(r: RangoFechas): Promise<any[]>;
    nominaTopEmpleados(r: RangoFechas, limite: number): Promise<any[]>;
    nominaBorradoresViejos(dias: number): Promise<number>;
    turnosKpis(r: RangoFechas): Promise<any>;
    turnosPorTipo(r: RangoFechas): Promise<any[]>;
    turnosPorMes(r: RangoFechas): Promise<any[]>;
    bonosPorMes(r: RangoFechas): Promise<any[]>;
    prestamosEmpleadosResumen(r: RangoFechas): Promise<any>;
    totalEmpleados(): Promise<number>;
}
