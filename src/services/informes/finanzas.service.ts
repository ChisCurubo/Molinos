import { IFinanzasRepository, } from '../../ports/informes/repository_port/finanzas.repository.interface';
import { IInformesRepository, RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IFinanzasService } from '../../ports/informes/service_port/finanzas.service.interface';
import { Alerta } from '../../ports/informes/service_port/informes.service.interface';
import { n, nn, redondear, pct, mesesDelRango, serieMensual, bloquePago } from './informes.service';
import { METODOS_CXP_CAJA } from '../../repositories/informes/finanzas.repository';

const DIAS_BORRADOR_VIEJO = 15;
const AUSENTISMO_ALTO_PCT = 10;     // % de turnos con ausencia a partir del cual se avisa

const ymd = (d: any): string | null => {
    if (!d) return null;
    if (typeof d === 'string') return d.slice(0, 10);
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const r2 = (v: number) => redondear(v, 2) as number;

// Quincenas cuyo inicio (día 1 o 16) cae dentro del rango: es la misma regla del SQL (PERIODO_NOMINA).
function quincenasDelRango(r: RangoFechas): { clave: string; anio: number; mes: number; quincena: number }[] {
    const out: { clave: string; anio: number; mes: number; quincena: number }[] = [];
    for (const m of mesesDelRango(r)) {
        const [anio, mes] = m.split('-').map(Number);
        for (const q of [1, 2]) {
            const inicio = `${m}-${q === 1 ? '01' : '16'}`;
            if (inicio >= r.desde && inicio <= r.hasta) out.push({ clave: `${m}-Q${q}`, anio, mes, quincena: q });
        }
    }
    return out;
}

export class FinanzasService implements IFinanzasService {
    // `informes` solo se usa para reutilizar el bloque de pagos de material, flete y agua (misma fuente que el dashboard de Material).
    constructor(private repo: IFinanzasRepository, private informes: IInformesRepository) {}

    // ======================= PAGOS (tesorería) =======================
    async dashboardPagos(r: RangoFechas): Promise<any> {
        const [cxp, saldoCat, antig, acreedores, venc, sinLimite, cxc, prestamos, saf, antic,
            creadas, metodos, insTes, cobros, gastos, antes, gastosCat, ingresosCat, cuentas] = await Promise.all([
            this.repo.cxpResumenHoy(), this.repo.saldoPorCategoria(), this.repo.antiguedadSaldos(), this.repo.mayoresAcreedores(10),
            this.repo.proximosVencimientos(10), this.repo.cxpSinFechaLimite(), this.repo.cxcResumenHoy(), this.repo.prestamosFinancieros(),
            this.repo.saldosAFavorHoy(), this.repo.anticiposHoy(),
            this.repo.cxpCreadasEnRango(r), this.repo.abonosPorMetodo(r), this.repo.ingresosTesoreriaPorMes(r), this.repo.cobrosCxcPorMes(r),
            this.repo.gastosCxpPorMes(r), this.repo.flujoAcumuladoAntesDe(r.desde), this.repo.gastosPorCategoria(r),
            this.repo.ingresosPorCategoria(r), this.repo.gastosPorCuentaBancaria(r)
        ]);
        const meses = mesesDelRango(r);
        const [pmE, pmM, pmT, pfE, pfM, pfT, paE, paM, paT] = await Promise.all(
            (['material', 'flete', 'agua'] as const).flatMap(c => [this.informes.pagosPorEstado(c, r), this.informes.pagosPorMes(c, r), this.informes.saldoPorTercero(c, r, 10)]));

        // Flujo de caja (dinero real): ingresos de tesorería + cobros de CxC  −  abonos de CxP en métodos reales.
        const tes = new Map(insTes.map(x => [x.mes, n(x.valor)])), cob = new Map(cobros.map(x => [x.mes, n(x.valor)])), gas = new Map(gastos.map(x => [x.mes, n(x.valor)]));
        const saldoInicial = n(antes.ingresos_tesoreria) + n(antes.cobros_cxc) - n(antes.gastos_cxp);
        let acumulado = saldoInicial;
        const flujo = meses.map(mes => {
            const ingresos = (tes.get(mes) ?? 0) + (cob.get(mes) ?? 0), egresos = gas.get(mes) ?? 0;
            acumulado += ingresos - egresos;
            return { mes, ingresos_tesoreria: r2(tes.get(mes) ?? 0), cobros_cxc: r2(cob.get(mes) ?? 0), ingresos: r2(ingresos), gastos: r2(egresos),
                saldo_mes: r2(ingresos - egresos), saldo_acumulado: r2(acumulado) };
        });
        const ingresosTotal = flujo.reduce((s, f) => s + f.ingresos, 0), gastosTotal = flujo.reduce((s, f) => s + f.gastos, 0);

        const reales = metodos.filter(m => METODOS_CXP_CAJA.includes(m.metodo));
        const compensaciones = metodos.filter(m => !METODOS_CXP_CAJA.includes(m.metodo));
        const sinCuentaN = reales.reduce((s, m) => s + n(m.sin_cuenta), 0);

        const alertas: Alerta[] = [];
        if (n(cxp.cuentas_vencidas) > 0) alertas.push({ nivel: 'critico', codigo: 'CXP_VENCIDAS', cantidad: n(cxp.cuentas_vencidas), mensaje: `${n(cxp.cuentas_vencidas)} cuenta(s) por pagar vencidas por $${Math.round(n(cxp.saldo_vencido)).toLocaleString('es-CO')}` });
        if (n(cxp.saldo_por_vencer_30d) > 0) alertas.push({ nivel: 'aviso', codigo: 'CXP_POR_VENCER', cantidad: venc.filter(v => n(v.dias_para_vencer) >= 0 && n(v.dias_para_vencer) <= 30).length, mensaje: `$${Math.round(n(cxp.saldo_por_vencer_30d)).toLocaleString('es-CO')} vencen en los próximos 30 días` });
        if (n(sinLimite.cuentas) > 0) alertas.push({ nivel: 'info', codigo: 'CXP_SIN_FECHA_LIMITE', cantidad: n(sinLimite.cuentas), mensaje: `${n(sinLimite.cuentas)} cuenta(s) con saldo no tienen fecha límite: no se puede medir su vencimiento` });
        if (sinCuentaN > 0) alertas.push({ nivel: 'aviso', codigo: 'ABONOS_SIN_CUENTA_BANCARIA', cantidad: sinCuentaN, mensaje: `${sinCuentaN} abono(s) en dinero real del rango no registran de qué cuenta bancaria salieron` });
        if (n(cxc.saldo_vencido) > 0) alertas.push({ nivel: 'aviso', codigo: 'CXC_VENCIDAS', cantidad: n(cxc.cuentas), mensaje: `$${Math.round(n(cxc.saldo_vencido)).toLocaleString('es-CO')} por cobrar están vencidos` });
        if (n(saf.registros) > 0) alertas.push({ nivel: 'info', codigo: 'SALDOS_A_FAVOR', cantidad: n(saf.registros), mensaje: `${n(saf.registros)} saldo(s) a favor de terceros por $${Math.round(n(saf.saldo)).toLocaleString('es-CO')} aún sin aplicar o devolver` });
        if (acumulado < 0) alertas.push({ nivel: 'critico', codigo: 'CAJA_NEGATIVA', cantidad: 1, mensaje: 'El saldo acumulado de caja al cierre del rango es negativo' });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                // caja del rango
                ingresos: r2(ingresosTotal), gastos: r2(gastosTotal), saldo_rango: r2(ingresosTotal - gastosTotal),
                saldo_inicial: r2(saldoInicial), saldo_final: r2(acumulado),
                compensaciones_internas: r2(compensaciones.reduce((s, m) => s + n(m.valor), 0)),
                // cuentas por pagar (foto de hoy)
                cxp_abiertas: n(cxp.abiertas), cxp_saldo: n(cxp.saldo), cxp_valor_total: n(cxp.valor_total), cxp_pagado: n(cxp.pagado),
                cxp_pct_pagado: pct(n(cxp.pagado), n(cxp.valor_total)),
                cxp_saldo_vencido: n(cxp.saldo_vencido), cxp_cuentas_vencidas: n(cxp.cuentas_vencidas), cxp_saldo_por_vencer_30d: n(cxp.saldo_por_vencer_30d),
                cxp_creadas_en_rango: n(creadas.cuentas), cxp_creadas_valor: n(creadas.valor),
                // cuentas por cobrar (foto de hoy)
                cxc_saldo: n(cxc.saldo), cxc_saldo_vencido: n(cxc.saldo_vencido), cxc_cuentas: n(cxc.cuentas),
                // deuda financiera y créditos a favor de terceros
                prestamos_saldo: r2(prestamos.reduce((s, p) => s + n(p.saldo_pendiente), 0)),
                saldos_a_favor: n(saf.saldo), anticipos_disponibles: n(antic.saldo)
            },
            series: { flujo_por_mes: flujo },
            gastos_por_categoria: gastosCat.map(c => ({ categoria: c.categoria, color: c.color, abonos: n(c.abonos), total: n(c.total) })),
            ingresos_por_categoria: ingresosCat.map(c => ({ categoria: c.categoria, ingresos: n(c.ingresos), total: n(c.total) })),
            saldo_por_categoria: saldoCat.map(c => ({ categoria: c.categoria, color: c.color, cuentas: n(c.cuentas), valor_total: n(c.valor_total), saldo: n(c.saldo) })),
            antiguedad_saldos: antig.map(a => ({ rango: a.rango, cuentas: n(a.cuentas), saldo: n(a.saldo) })),
            mayores_acreedores: acreedores.map(a => ({ tercero: a.tercero ?? 'Sin asignar', tipo: a.tipo, cuentas: n(a.cuentas), valor_total: n(a.valor_total), saldo: n(a.saldo) })),
            proximos_vencimientos: venc.map(v => ({ id: v.id, concepto: v.concepto, categoria: v.categoria, tercero: v.tercero ?? 'Sin asignar', fecha_limite: ymd(v.fecha_limite),
                saldo: n(v.saldo), dias_para_vencer: n(v.dias_para_vencer), vencida: n(v.dias_para_vencer) < 0 })),
            pagos_por_metodo: metodos.map(m => ({ metodo: m.metodo, abonos: n(m.abonos), valor: n(m.valor), dinero_real: METODOS_CXP_CAJA.includes(m.metodo), sin_cuenta_bancaria: n(m.sin_cuenta) })),
            gastos_por_cuenta_bancaria: cuentas.map(c => ({ cuenta: c.cuenta, abonos: n(c.abonos), total: n(c.total) })),
            prestamos_financieros: prestamos.map(p => ({ id: p.id, nombre: p.nombre, fecha: ymd(p.fecha_adquisicion), monto_principal: n(p.monto_principal),
                tasa_interes: n(p.tasa_interes), saldo_pendiente: n(p.saldo_pendiente), pct_pendiente: pct(n(p.saldo_pendiente), n(p.monto_principal)) })),
            pagos_operativos: {      // lo que se le paga a mineros, volqueteros y proveedores de agua por la operación
                material: bloquePago(pmE, pmM, meses, pmT), flete: bloquePago(pfE, pfM, meses, pfT), agua: bloquePago(paE, paM, meses, paT)
            },
            alertas
        };
    }

    // ======================= NÓMINA =======================
    async dashboardNomina(r: RangoFechas): Promise<any> {
        const [k, porQ, porTipo, top, borr, tk, tTipo, tMes, bonos, prest, empleados] = await Promise.all([
            this.repo.nominaKpis(r), this.repo.nominaPorQuincena(r), this.repo.nominaPorTipoPago(r), this.repo.nominaTopEmpleados(r, 10),
            this.repo.nominaBorradoresViejos(DIAS_BORRADOR_VIEJO),
            this.repo.turnosKpis(r), this.repo.turnosPorTipo(r), this.repo.turnosPorMes(r), this.repo.bonosPorMes(r),
            this.repo.prestamosEmpleadosResumen(r), this.repo.totalEmpleados()
        ]);
        const meses = mesesDelRango(r);
        const quincenas = quincenasDelRango(r);
        const porClave = new Map(porQ.map(x => [`${x.anio}-${String(x.mes).padStart(2, '0')}-Q${x.quincena}`, x]));

        const bruto = n(k.bruto), bonosTot = n(k.bonos);
        const descuentos = n(k.descuento_prestamo) + n(k.seguridad_social) + n(k.otros_descuentos);
        const ausentismo = pct(n(tk.ausencias), n(tk.turnos));

        const alertas: Alerta[] = [];
        if (n(k.liquidaciones) === 0 && n(tk.turnos) > 0) alertas.push({ nivel: 'aviso', codigo: 'TURNOS_SIN_LIQUIDACION', cantidad: n(tk.turnos), mensaje: `Hay ${n(tk.turnos)} turno(s) registrados en el rango pero ninguna liquidación de nómina` });
        if (n(k.borradores) > 0) alertas.push({ nivel: 'info', codigo: 'LIQUIDACIONES_EN_BORRADOR', cantidad: n(k.borradores), mensaje: `${n(k.borradores)} liquidación(es) siguen en borrador: aún no generan cuenta por pagar` });
        if (borr > 0) alertas.push({ nivel: 'aviso', codigo: 'BORRADORES_VIEJOS', cantidad: borr, mensaje: `${borr} liquidación(es) llevan más de ${DIAS_BORRADOR_VIEJO} días en borrador` });
        if (n(k.confirmadas_sin_cxp) > 0) alertas.push({ nivel: 'critico', codigo: 'CONFIRMADAS_SIN_CXP', cantidad: n(k.confirmadas_sin_cxp), mensaje: `${n(k.confirmadas_sin_cxp)} liquidación(es) confirmadas no tienen cuenta por pagar` });
        if (ausentismo !== null && ausentismo >= AUSENTISMO_ALTO_PCT) alertas.push({ nivel: 'info', codigo: 'AUSENTISMO_ALTO', cantidad: n(tk.ausencias), mensaje: `El ausentismo del rango es de ${ausentismo} % de los turnos` });
        if (n(prest.saldo_por_cobrar) > 0) alertas.push({ nivel: 'info', codigo: 'PRESTAMOS_EMPLEADOS_PENDIENTES', cantidad: n(prest.empleados_con_saldo), mensaje: `${n(prest.empleados_con_saldo)} empleado(s) deben $${Math.round(n(prest.saldo_por_cobrar)).toLocaleString('es-CO')} de préstamos` });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                empleados_registrados: empleados,
                liquidaciones: n(k.liquidaciones), empleados_liquidados: n(k.empleados), confirmadas: n(k.confirmadas), borradores: n(k.borradores),
                bruto: r2(bruto), recargo_dominical_festivo: r2(n(k.recargo_dominical_festivo)), bonos: r2(bonosTot), devengado: r2(bruto + bonosTot),
                descuento_prestamo: r2(n(k.descuento_prestamo)), seguridad_social: r2(n(k.seguridad_social)), otros_descuentos: r2(n(k.otros_descuentos)),
                descuentos: r2(descuentos), neto: r2(n(k.neto)),
                cxp_nomina_valor: n(k.cxp_valor), cxp_nomina_pagado: n(k.cxp_pagado), cxp_nomina_saldo: r2(n(k.cxp_valor) - n(k.cxp_pagado)),
                pct_nomina_pagada: pct(n(k.cxp_pagado), n(k.cxp_valor)),
                neto_promedio_por_liquidacion: n(k.liquidaciones) ? r2(n(k.neto) / n(k.liquidaciones)) : null,
                turnos: n(tk.turnos), horas_trabajadas: redondear(n(tk.horas), 2), ausencias: n(tk.ausencias), turnos_festivos: n(tk.festivos), ausentismo_pct: ausentismo,
                bonos_registrados: r2(bonos.reduce((s, b) => s + n(b.valor), 0)), bonos_cantidad: bonos.reduce((s, b) => s + n(b.bonos), 0),
                prestado_en_rango: n(prest.prestado_rango), prestamos_en_rango: n(prest.prestamos_rango),
                prestamos_saldo_por_cobrar: n(prest.saldo_por_cobrar), empleados_con_prestamo_pendiente: n(prest.empleados_con_saldo)
            },
            series: {
                por_quincena: quincenas.map(q => {
                    const f = porClave.get(q.clave);
                    return { quincena: q.clave, liquidaciones: n(f?.liquidaciones), bruto: n(f?.bruto), bonos: n(f?.bonos), descuentos: n(f?.descuentos), neto: n(f?.neto) };
                }),
                turnos_por_mes: serieMensual(meses, tMes, f => ({ turnos: n(f?.turnos), horas: redondear(n(f?.horas), 2), ausencias: n(f?.ausencias) })),
                bonos_por_mes: serieMensual(meses, bonos, f => ({ bonos: n(f?.bonos), valor: n(f?.valor) }))
            },
            distribuciones: {
                por_tipo_pago: porTipo.map(t => ({ tipo_pago: t.tipo_pago, liquidaciones: n(t.liquidaciones), bruto: n(t.bruto), neto: n(t.neto) })),
                turnos_por_tipo: tTipo.map(t => ({ tipo_turno: t.tipo_turno, recargo_porcentaje: n(t.recargo_porcentaje), turnos: n(t.turnos), horas: redondear(n(t.horas), 2), ausencias: n(t.ausencias) })),
                composicion_neto: [
                    { concepto: 'Bruto', valor: r2(bruto) }, { concepto: 'Bonos', valor: r2(bonosTot) },
                    { concepto: 'Préstamos descontados', valor: -r2(n(k.descuento_prestamo)) }, { concepto: 'Seguridad social', valor: -r2(n(k.seguridad_social)) },
                    { concepto: 'Otros descuentos', valor: -r2(n(k.otros_descuentos)) }, { concepto: 'Neto', valor: r2(n(k.neto)) }
                ]
            },
            top_empleados: top.map(e => ({ id_empleado: e.id_empleado, empleado: e.empleado, labor: e.labor ?? null, liquidaciones: n(e.liquidaciones), bruto: n(e.bruto), neto: n(e.neto) })),
            alertas
        };
    }
}
