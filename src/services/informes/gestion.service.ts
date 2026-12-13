import { IGestionRepository } from '../../ports/informes/repository_port/gestion.repository.interface';
import { IFinanzasRepository } from '../../ports/informes/repository_port/finanzas.repository.interface';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IGestionService } from '../../ports/informes/service_port/gestion.service.interface';
import { IFinanzasService } from '../../ports/informes/service_port/finanzas.service.interface';
import { Alerta } from '../../ports/informes/service_port/informes.service.interface';
import { n, nn, redondear, pct, mesesDelRango } from './informes.service';

const r2 = (v: number) => redondear(v, 2) as number;
const variacion = (actual: number, anterior: number): number | null => (anterior > 0 ? redondear(((actual - anterior) / anterior) * 100, 1) : null);
const ymd = (d: any): string | null => {
    if (!d) return null;
    if (typeof d === 'string') return d.slice(0, 10);
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

// Periodo inmediatamente anterior y de igual duración (para comparar "este rango" contra "el anterior").
export function rangoAnterior(r: RangoFechas): RangoFechas {
    const dia = 86400000, d = (s: string) => new Date(`${s}T00:00:00Z`).getTime();
    const dias = Math.round((d(r.hasta) - d(r.desde)) / dia) + 1;
    const hasta = d(r.desde) - dia, desde = hasta - (dias - 1) * dia;
    return { desde: new Date(desde).toISOString().slice(0, 10), hasta: new Date(hasta).toISOString().slice(0, 10) };
}

// ---- Secciones de gasto: agrupan las categorías de cuentas por pagar. Se mantiene aquí (no en la BD) para poder ajustarlo sin migración. ----
// `naturaleza` separa lo que cuesta operar de lo que es inversión o movimiento financiero, para no mezclar "gasto" con "comprar un compresor".
type Naturaleza = 'operacion' | 'inversion' | 'financiero';
const SECCIONES: { seccion: string; naturaleza: Naturaleza; categorias: string[] }[] = [
    { seccion: 'Operación minera', naturaleza: 'operacion', categorias: ['Material', 'Flete volqueta', 'Cargue', 'Báscula', 'Combustible', 'Agua', 'Mula', 'Gasto de viaje', 'Compra proveedor', 'Deuda proveedor'] },
    { seccion: 'Procesamiento y laboratorio', naturaleza: 'operacion', categorias: ['Maquila', 'Análisis'] },
    { seccion: 'Personal', naturaleza: 'operacion', categorias: ['Nómina', 'Bono empleado'] },
    { seccion: 'Planta y administración', naturaleza: 'operacion', categorias: ['Alquiler', 'Gasto Directo', 'Otro'] },
    { seccion: 'Inversión', naturaleza: 'inversion', categorias: ['Inversión Planta'] },
    { seccion: 'Financiero y terceros', naturaleza: 'financiero', categorias: ['Préstamo financiero', 'Préstamo empleado', 'Anticipo', 'Devolución sobrepago', 'Distribución excedente'] }
];
const OTROS = { seccion: 'Otras categorías', naturaleza: 'operacion' as Naturaleza };
const norm = (s: string) => s.trim().toLowerCase();
const seccionDe = (categoria: string) => {
    const s = SECCIONES.find(x => x.categorias.some(c => norm(c) === norm(categoria)));
    return s ? { seccion: s.seccion, naturaleza: s.naturaleza } : OTROS;
};

// ---- Origen del dinero que entra ----
const FUENTE_INGRESO: Record<string, string> = { 'Préstamo recibido': 'Financiación', 'Aporte de socio': 'Capital de socios', 'Venta': 'Ventas', 'Cobro a tercero': 'Cobros', 'Otro': 'Otros' };
const FUENTE_COBROS = 'Cobros de cuentas por cobrar';

const DIAS_SIN_ABONO_PRESTAMO = 60;
const SALTO_ALERTA_PCT = 50;           // una sección que crece más de esto (y pesa ≥ 5 %) genera alerta
const CONCENTRACION_ALERTA_PCT = 50;   // una sola sección con más de esto del gasto
const FINANCIACION_ALERTA_PCT = 50;    // ingresos que dependen de préstamos

export class GestionService implements IGestionService {
    constructor(private repo: IGestionRepository, private finanzas: IFinanzasRepository, private finanzasSvc: IFinanzasService) {}

    // ======================= GASTOS POR SECCIÓN =======================
    async dashboardGastos(r: RangoFechas): Promise<any> {
        const ant = rangoAnterior(r);
        const [cat, catAnt, catMes, pagadoCat, pagadoMes, top, terceros, directo] = await Promise.all([
            this.repo.causadoPorCategoria(r), this.repo.causadoPorCategoria(ant), this.repo.causadoPorCategoriaMes(r),
            this.finanzas.gastosPorCategoria(r), this.finanzas.gastosCxpPorMes(r), this.repo.topGastos(r, 10), this.repo.topTercerosGasto(r, 10), this.repo.gastoDirectoPorTipo(r)
        ]);
        const meses = mesesDelRango(r);

        const totalCausado = cat.reduce((s, c) => s + n(c.causado), 0);
        const totalAnterior = catAnt.reduce((s, c) => s + n(c.causado), 0);
        const totalPagado = pagadoCat.reduce((s, c) => s + n(c.total), 0);
        const anteriorPorCat = new Map(catAnt.map(c => [norm(c.categoria), n(c.causado)]));
        const pagadoPorCat = new Map(pagadoCat.map(c => [norm(c.categoria), n(c.total)]));

        // Una fila por categoría (incluye las que solo tuvieron pagos en el rango, sin obligaciones nuevas).
        const nombres = new Map<string, { categoria: string; color: string | null }>();
        for (const c of [...cat, ...pagadoCat]) if (!nombres.has(norm(c.categoria))) nombres.set(norm(c.categoria), { categoria: c.categoria, color: c.color ?? null });
        const filasCat = [...nombres.entries()].map(([k, v]) => {
            const c = cat.find(x => norm(x.categoria) === k), sec = seccionDe(v.categoria);
            const causado = n(c?.causado), pagado = pagadoPorCat.get(k) ?? 0, anterior = anteriorPorCat.get(k) ?? 0;
            return { categoria: v.categoria, color: v.color, seccion: sec.seccion, naturaleza: sec.naturaleza, cuentas: n(c?.cuentas),
                causado: r2(causado), pct_causado: pct(causado, totalCausado), pagado: r2(pagado), pct_pagado: pct(pagado, totalPagado),
                saldo: r2(n(c?.saldo)), anterior: r2(anterior), variacion_pct: variacion(causado, anterior) };
        }).sort((a, b) => b.causado - a.causado || b.pagado - a.pagado);

        const nombresSecc = [...SECCIONES.map(s => ({ seccion: s.seccion, naturaleza: s.naturaleza })), OTROS];
        const secciones = nombresSecc.map(s => {
            const cats = filasCat.filter(c => c.seccion === s.seccion);
            const causado = cats.reduce((x, c) => x + c.causado, 0), pagado = cats.reduce((x, c) => x + c.pagado, 0), anterior = cats.reduce((x, c) => x + c.anterior, 0);
            return { seccion: s.seccion, naturaleza: s.naturaleza, causado: r2(causado), pct_causado: pct(causado, totalCausado), pagado: r2(pagado), pct_pagado: pct(pagado, totalPagado),
                saldo: r2(cats.reduce((x, c) => x + c.saldo, 0)), cuentas: cats.reduce((x, c) => x + c.cuentas, 0), anterior: r2(anterior), variacion_pct: variacion(causado, anterior),
                categorias: cats.map(c => ({ ...c, pct_en_seccion: pct(c.causado, causado) })) };
        }).filter(s => s.categorias.length > 0 || s.seccion !== OTROS.seccion).sort((a, b) => b.causado - a.causado);

        const porNaturaleza = (nat: Naturaleza) => secciones.filter(s => s.naturaleza === nat).reduce((x, s) => x + s.causado, 0);
        const causadoPorMes = new Map<string, number>();
        const mesSeccion = new Map<string, number>();
        for (const f of catMes) {
            causadoPorMes.set(f.mes, (causadoPorMes.get(f.mes) ?? 0) + n(f.causado));
            const k = `${f.mes}|${seccionDe(f.categoria).seccion}`;
            mesSeccion.set(k, (mesSeccion.get(k) ?? 0) + n(f.causado));
        }
        const pico = [...causadoPorMes.entries()].sort((a, b) => b[1] - a[1])[0];
        const top3 = filasCat.slice(0, 3).reduce((s, c) => s + c.causado, 0);
        const mayor = secciones[0];

        const alertas: Alerta[] = [];
        for (const s of secciones) {
            if (s.variacion_pct !== null && s.variacion_pct >= SALTO_ALERTA_PCT && (s.pct_causado ?? 0) >= 5)
                alertas.push({ nivel: 'aviso', codigo: 'SECCION_EN_ALZA', cantidad: s.cuentas, mensaje: `${s.seccion} creció ${s.variacion_pct} % frente al periodo anterior y pesa ${s.pct_causado} % del gasto` });
        }
        if (mayor && (mayor.pct_causado ?? 0) >= CONCENTRACION_ALERTA_PCT)
            alertas.push({ nivel: 'info', codigo: 'GASTO_CONCENTRADO', cantidad: mayor.cuentas, mensaje: `${mayor.seccion} concentra ${mayor.pct_causado} % del gasto del rango` });
        const inversion = porNaturaleza('inversion');
        if (inversion > 0) alertas.push({ nivel: 'info', codigo: 'HAY_INVERSION', cantidad: 1, mensaje: `$${Math.round(inversion).toLocaleString('es-CO')} del gasto son inversión (no costo de operar): usa "gasto operativo" para medir el costo real` });
        const otras = secciones.find(s => s.seccion === OTROS.seccion);
        if (otras && otras.causado > 0) alertas.push({ nivel: 'aviso', codigo: 'CATEGORIAS_SIN_SECCION', cantidad: otras.categorias.length, mensaje: `${otras.categorias.length} categoría(s) no están asignadas a ninguna sección: ${otras.categorias.map(c => c.categoria).join(', ')}` });

        return {
            rango: r, periodo_anterior: ant, generado_en: new Date().toISOString(),
            kpis: {
                gasto_causado: r2(totalCausado), gasto_pagado: r2(totalPagado), saldo_por_pagar: r2(cat.reduce((s, c) => s + n(c.saldo), 0)),
                gasto_operativo: r2(porNaturaleza('operacion')), inversion: r2(inversion), financiero: r2(porNaturaleza('financiero')),
                pct_operativo: pct(porNaturaleza('operacion'), totalCausado), pct_inversion: pct(inversion, totalCausado), pct_financiero: pct(porNaturaleza('financiero'), totalCausado),
                cuentas: cat.reduce((s, c) => s + n(c.cuentas), 0), promedio_mensual: r2(totalCausado / Math.max(meses.length, 1)),
                mes_pico: pico ? { mes: pico[0], valor: r2(pico[1]) } : null,
                mayor_seccion: mayor && mayor.causado > 0 ? { seccion: mayor.seccion, pct: mayor.pct_causado } : null,
                mayor_categoria: filasCat[0] && filasCat[0].causado > 0 ? { categoria: filasCat[0].categoria, pct: filasCat[0].pct_causado } : null,
                concentracion_top3_pct: pct(top3, totalCausado),
                causado_periodo_anterior: r2(totalAnterior), variacion_pct: variacion(totalCausado, totalAnterior)
            },
            por_seccion: secciones,
            por_categoria: filasCat,
            series: {
                meses,
                por_mes_total: meses.map(m => ({ mes: m, causado: r2(causadoPorMes.get(m) ?? 0) })),
                por_seccion: secciones.map(s => ({ seccion: s.seccion, valores: meses.map(m => r2(mesSeccion.get(`${m}|${s.seccion}`) ?? 0)) })),
                pagado_por_mes: meses.map(m => ({ mes: m, pagado: r2(n(pagadoMes.find(x => x.mes === m)?.valor)) }))
            },
            mayores_gastos: top.map(t => ({ id: t.id, concepto: t.concepto, categoria: t.categoria, tercero: t.tercero ?? 'Sin asignar', fecha: ymd(t.fecha),
                valor_total: n(t.valor_total), valor_pagado: n(t.valor_pagado), estado: t.estado, pct_del_gasto: pct(n(t.valor_total), totalCausado) })),
            mayores_terceros: terceros.map(t => ({ tercero: t.tercero ?? 'Sin asignar', tipo: t.tipo, cuentas: n(t.cuentas), causado: r2(n(t.causado)), pct_causado: pct(n(t.causado), totalCausado) })),
            gasto_directo_por_tipo: directo.map(d => ({ tipo: d.tipo, gastos: n(d.gastos), total: n(d.total) })),
            definiciones: {
                gasto_causado: 'Cuentas por pagar creadas en el rango (obligaciones nuevas, estén pagadas o no).',
                gasto_pagado: 'Dinero real que salió en el rango (mismo criterio del flujo de caja).',
                secciones: SECCIONES.map(s => ({ seccion: s.seccion, naturaleza: s.naturaleza, categorias: s.categorias }))
            },
            alertas
        };
    }

    // ======================= INGRESOS =======================
    async dashboardIngresos(r: RangoFechas): Promise<any> {
        const [porMes, cuentas, cobrosCat, cobrosMetodo, cobrosMes, ant, deudores, cxc] = await Promise.all([
            this.repo.ingresosPorCategoriaMes(r), this.repo.ingresosPorCuentaBancaria(r), this.repo.cobrosPorCategoria(r), this.repo.cobrosPorMetodo(r),
            this.finanzas.cobrosCxcPorMes(r), this.repo.cxcAntiguedad(), this.repo.cxcMayoresDeudores(10), this.finanzas.cxcResumenHoy()
        ]);
        const meses = mesesDelRango(r);
        const total = (cat: string) => porMes.filter(x => x.categoria === cat).reduce((s, x) => s + n(x.total), 0);
        const tesoreria = porMes.reduce((s, x) => s + n(x.total), 0);
        const cobros = cobrosMes.reduce((s, x) => s + n(x.valor), 0);
        const ingresos = tesoreria + cobros;

        // Una serie por origen (categoría de tesorería + cobros de cuentas por cobrar), alineada con los meses para barras apiladas.
        const categorias = [...new Set(porMes.map(x => x.categoria as string))];
        const serie = (nombre: string, fuente: string, valores: number[]) => ({ origen: nombre, fuente, total: r2(valores.reduce((s, v) => s + v, 0)), pct: pct(valores.reduce((s, v) => s + v, 0), ingresos), valores: valores.map(r2) });
        const series = [
            ...categorias.map(c => serie(c, FUENTE_INGRESO[c] ?? 'Otros', meses.map(m => n(porMes.find(x => x.mes === m && x.categoria === c)?.total)))),
            ...(cobros > 0 ? [serie(FUENTE_COBROS, FUENTE_COBROS, meses.map(m => n(cobrosMes.find(x => x.mes === m)?.valor)))] : [])
        ].sort((a, b) => b.total - a.total);
        const porFuente = [...new Set(series.map(s => s.fuente))].map(f => {
            const t = series.filter(s => s.fuente === f).reduce((x, s) => x + s.total, 0);
            return { fuente: f, total: r2(t), pct: pct(t, ingresos) };
        }).sort((a, b) => b.total - a.total);

        const mesTotal = meses.map(m => ({ mes: m, ingresos: r2(porMes.filter(x => x.mes === m).reduce((s, x) => s + n(x.total), 0) + n(cobrosMes.find(x => x.mes === m)?.valor)) }));
        const pico = [...mesTotal].sort((a, b) => b.ingresos - a.ingresos)[0];
        const financiacion = total('Préstamo recibido'), ventas = total('Venta');

        const alertas: Alerta[] = [];
        if (ventas === 0) alertas.push({ nivel: 'info', codigo: 'SIN_INGRESOS_POR_VENTA', cantidad: 0, mensaje: 'No hay ventas registradas en tesorería en el rango: lo que entra por vender concentrado no aparece en este tablero' });
        if (pct(financiacion, ingresos) !== null && (pct(financiacion, ingresos) as number) >= FINANCIACION_ALERTA_PCT)
            alertas.push({ nivel: 'aviso', codigo: 'DEPENDENCIA_DE_PRESTAMOS', cantidad: 1, mensaje: `${pct(financiacion, ingresos)} % del dinero que entró en el rango son préstamos recibidos` });
        if (n(cxc.saldo_vencido) > 0) alertas.push({ nivel: 'aviso', codigo: 'CXC_VENCIDAS', cantidad: n(cxc.cuentas), mensaje: `$${Math.round(n(cxc.saldo_vencido)).toLocaleString('es-CO')} por cobrar están vencidos` });
        if (ingresos === 0) alertas.push({ nivel: 'info', codigo: 'SIN_INGRESOS', cantidad: 0, mensaje: 'No entró dinero en el rango' });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                ingresos: r2(ingresos), tesoreria: r2(tesoreria), cobros_cxc: r2(cobros),
                financiacion: r2(financiacion), pct_financiacion: pct(financiacion, ingresos),
                capital_socios: r2(total('Aporte de socio')), pct_capital_socios: pct(total('Aporte de socio'), ingresos),
                ventas: r2(ventas), pct_ventas: pct(ventas, ingresos),
                promedio_mensual: r2(ingresos / Math.max(meses.length, 1)), mes_pico: pico && pico.ingresos > 0 ? pico : null,
                movimientos: porMes.reduce((s, x) => s + n(x.ingresos), 0),
                cxc_saldo: n(cxc.saldo), cxc_saldo_vencido: n(cxc.saldo_vencido), cxc_cuentas: n(cxc.cuentas),
                compensaciones_cobros: r2(cobrosMetodo.filter(m => !['efectivo', 'transferencia', 'otro'].includes(m.metodo)).reduce((s, m) => s + n(m.valor), 0))
            },
            series: { meses, por_origen: series, total_por_mes: mesTotal },
            por_fuente: porFuente,
            por_cuenta_bancaria: cuentas.map(c => ({ cuenta: c.cuenta, ingresos: n(c.ingresos), total: n(c.total), pct: pct(n(c.total), tesoreria) })),
            cobros_por_categoria: cobrosCat.map(c => ({ categoria: c.categoria, cobros: n(c.cobros), total: n(c.total) })),
            cobros_por_metodo: cobrosMetodo.map(m => ({ metodo: m.metodo, cobros: n(m.cobros), valor: n(m.valor), dinero_real: ['efectivo', 'transferencia', 'otro'].includes(m.metodo) })),
            cuentas_por_cobrar: {
                antiguedad: ant.map(a => ({ rango: a.rango, cuentas: n(a.cuentas), saldo: n(a.saldo) })),
                mayores_deudores: deudores.map(d => ({ tercero: d.tercero ?? 'Sin asignar', tipo: d.tipo, cuentas: n(d.cuentas), valor_total: n(d.valor_total), saldo: n(d.saldo) }))
            },
            alertas
        };
    }

    // ======================= PRÉSTAMOS =======================
    async dashboardPrestamos(r: RangoFechas): Promise<any> {
        const [fin, movMes, hist, empl, emplMes, descMes, anticipos, saldosFavor] = await Promise.all([
            this.finanzas.prestamosFinancieros(), this.repo.movimientosPrestamoPorMes(r), this.repo.movimientosPrestamoHistorico(),
            this.repo.prestamosEmpleadosDetalle(50), this.repo.prestamosEmpleadosPorMes(r), this.repo.descuentosNominaPrestamoPorMes(r),
            this.finanzas.anticiposHoy(), this.finanzas.saldosAFavorHoy()
        ]);
        const meses = mesesDelRango(r);
        const histPor = new Map(hist.map(h => [Number(h.id_prestamo_fin), h]));
        const hoy = new Date().toISOString().slice(0, 10);
        const dias = (a: string | null) => (a ? Math.round((new Date(`${hoy}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000) : null);

        // ---- Préstamos financieros (la empresa DEBE) ----
        const principal = fin.reduce((s, p) => s + n(p.monto_principal), 0), saldo = fin.reduce((s, p) => s + n(p.saldo_pendiente), 0);
        const financieros = fin.map(p => {
            const h = histPor.get(Number(p.id)), ult = ymd(h?.ultimo_movimiento);
            return { id: p.id, nombre: p.nombre, fecha: ymd(p.fecha_adquisicion), monto_principal: n(p.monto_principal), tasa_interes: n(p.tasa_interes), saldo_pendiente: n(p.saldo_pendiente),
                pct_pendiente: pct(n(p.saldo_pendiente), n(p.monto_principal)), intereses_acumulados: r2(n(h?.intereses)), abonos_acumulados: r2(n(h?.abonos)),
                movimientos: n(h?.movimientos), ultimo_movimiento: ult, dias_sin_movimiento: dias(ult) };
        });
        const tasaPond = saldo > 0 ? fin.reduce((s, p) => s + n(p.tasa_interes) * n(p.saldo_pendiente), 0) / saldo : null;
        const mov = (t: string, m: string) => n(movMes.find(x => x.mes === m && x.tipo === t)?.valor);

        // ---- Préstamos a empleados (los empleados DEBEN) ----
        const prestado = empl.reduce((s, p) => s + n(p.valor), 0), cobrado = empl.reduce((s, p) => s + n(p.cobrado), 0), porCobrar = empl.reduce((s, p) => s + n(p.saldo), 0);
        const detalle = empl.map(p => {
            const sinSeguimiento = n(p.cxc_activas) === 0;
            return { id: p.id, id_empleado: p.id_empleado, empleado: p.empleado, fecha: ymd(p.fecha), concepto: p.concepto ?? null, valor: n(p.valor), cuotas: n(p.cuotas) || 1,
                cuota_valor: r2(n(p.valor) / (n(p.cuotas) || 1)), cobrado: n(p.cobrado), saldo: n(p.saldo), pct_cobrado: pct(n(p.cobrado), n(p.valor)),
                estado: sinSeguimiento ? 'sin_seguimiento' : n(p.saldo) <= 0 ? 'pagado' : 'en_curso' };
        });
        const sinSeg = detalle.filter(d => d.estado === 'sin_seguimiento');

        const alertas: Alerta[] = [];
        if (sinSeg.length) alertas.push({ nivel: 'critico', codigo: 'PRESTAMOS_EMPLEADOS_SIN_CXC', cantidad: sinSeg.length,
            mensaje: `${sinSeg.length} préstamo(s) a empleados por $${Math.round(sinSeg.reduce((s, d) => s + d.valor, 0)).toLocaleString('es-CO')} no tienen cuenta por cobrar activa: nadie está recuperando ese dinero` });
        const sinMov = financieros.filter(f => f.saldo_pendiente > 0 && (f.dias_sin_movimiento === null || f.dias_sin_movimiento > DIAS_SIN_ABONO_PRESTAMO));
        if (sinMov.length) alertas.push({ nivel: 'aviso', codigo: 'PRESTAMOS_SIN_ABONO', cantidad: sinMov.length, mensaje: `${sinMov.length} préstamo(s) financieros con saldo no tienen abonos ni intereses hace más de ${DIAS_SIN_ABONO_PRESTAMO} días` });
        const sinTasa = financieros.filter(f => f.saldo_pendiente > 0 && f.tasa_interes === 0);
        if (sinTasa.length) alertas.push({ nivel: 'info', codigo: 'PRESTAMOS_SIN_INTERES', cantidad: sinTasa.length, mensaje: `${sinTasa.length} préstamo(s) tienen tasa de interés 0 %: verifica que sea correcto` });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                // lo que la empresa debe (foto de hoy)
                deuda_financiera: r2(saldo), prestamos_financieros_activos: fin.length, principal_total: r2(principal), tasa_promedio_ponderada: redondear(tasaPond, 2),
                intereses_acumulados: r2(hist.reduce((s, h) => s + n(h.intereses), 0)), abonos_acumulados: r2(hist.reduce((s, h) => s + n(h.abonos), 0)),
                intereses_en_rango: r2(movMes.filter(x => x.tipo === 'interes').reduce((s, x) => s + n(x.valor), 0)), abonos_en_rango: r2(movMes.filter(x => x.tipo === 'abono').reduce((s, x) => s + n(x.valor), 0)),
                // lo que le deben a la empresa (foto de hoy salvo donde dice rango)
                prestado_a_empleados: r2(prestado), cobrado_a_empleados: r2(cobrado), por_cobrar_empleados: r2(porCobrar), pct_recuperado_empleados: pct(cobrado, prestado),
                prestamos_empleados: empl.length, prestamos_empleados_sin_seguimiento: sinSeg.length, valor_sin_seguimiento: r2(sinSeg.reduce((s, d) => s + d.valor, 0)),
                prestado_en_rango: r2(emplMes.reduce((s, x) => s + n(x.valor), 0)), descontado_en_nomina_rango: r2(descMes.reduce((s, x) => s + n(x.valor), 0)),
                // otros créditos con terceros
                anticipos_disponibles: n(anticipos.saldo), saldos_a_favor: n(saldosFavor.saldo),
                posicion_neta: r2(porCobrar + n(anticipos.saldo) + n(saldosFavor.saldo) - saldo)
            },
            series: {
                meses,
                financieros_por_mes: meses.map(m => ({ mes: m, intereses: r2(mov('interes', m)), abonos: r2(mov('abono', m)) })),
                empleados_por_mes: meses.map(m => ({ mes: m, prestado: r2(n(emplMes.find(x => x.mes === m)?.valor)), descontado_nomina: r2(n(descMes.find(x => x.mes === m)?.valor)) }))
            },
            prestamos_financieros: financieros,
            prestamos_empleados: detalle,
            definiciones: { posicion_neta: 'Por cobrar a empleados + anticipos y saldos a favor de terceros − deuda financiera. Negativa = debes más de lo que te deben.' },
            alertas
        };
    }

    // ======================= IMPUESTOS =======================
    async dashboardImpuestos(r: RangoFechas): Promise<any> {
        const [imp, impCuenta, retMes, retConc, iva, gastosMes, gasto] = await Promise.all([
            this.repo.impuestosAplicadosPorMes(r), this.repo.impuestosPorCuentaBancaria(r), this.repo.retencionesPorMes(r), this.repo.retencionesPorConcepto(r),
            this.repo.ivaRegistrado(r), this.finanzas.gastosCxpPorMes(r), this.repo.causadoPorCategoria(r)
        ]);
        const meses = mesesDelRango(r);
        const totalImp = imp.reduce((s, x) => s + n(x.valor), 0), baseImp = imp.reduce((s, x) => s + n(x.base), 0);
        const ret = (t: string) => retMes.filter(x => x.tipo === t).reduce((s, x) => s + n(x.valor), 0);
        const retTotal = ret('fuente') + ret('iva');
        const pagado = gastosMes.reduce((s, x) => s + n(x.valor), 0), causado = gasto.reduce((s, c) => s + n(c.causado), 0);
        const ivaTotal = n(iva.iva_compras) + n(iva.iva_alquileres);
        const ajustadas = retConc.reduce((s, c) => s + n(c.ajustadas), 0);
        const impuestos = [...new Set(imp.map(x => x.impuesto as string))];

        const alertas: Alerta[] = [];
        if (ajustadas > 0) alertas.push({ nivel: 'aviso', codigo: 'RETENCIONES_AJUSTADAS_A_MANO', cantidad: ajustadas, mensaje: `${ajustadas} retención(es) se corrigieron a mano en vez de calcularse con el catálogo: conviene revisarlas antes de declarar` });
        if (retTotal > 0) alertas.push({ nivel: 'info', codigo: 'RETENIDO_POR_DECLARAR', cantidad: retConc.reduce((s, c) => s + n(c.retenciones), 0), mensaje: `$${Math.round(retTotal).toLocaleString('es-CO')} retenidos en el rango corresponden a la DIAN: no hay registro de su pago en el sistema` });
        const exentasConCobro = impCuenta.filter(c => Number(c.exenta) === 1 && n(c.valor) > 0);
        if (exentasConCobro.length) alertas.push({ nivel: 'aviso', codigo: 'CUENTA_EXENTA_CON_4X1000', cantidad: exentasConCobro.length, mensaje: `${exentasConCobro.length} cuenta(s) marcadas como exentas de 4x1000 tienen cobros de ese impuesto` });
        if (ivaTotal === 0 && causado > 0) alertas.push({ nivel: 'info', codigo: 'SIN_IVA_REGISTRADO', cantidad: 0, mensaje: 'No hay IVA registrado en compras ni alquileres del rango: no se puede estimar el IVA descontable' });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                impuesto_4x1000: r2(totalImp), base_4x1000: r2(baseImp), cobros_4x1000: imp.reduce((s, x) => s + n(x.cobros), 0),
                pct_impuesto_sobre_pagado: pct(totalImp, pagado),
                retencion_fuente: r2(ret('fuente')), reteiva: r2(ret('iva')), retenido_total: r2(retTotal), pct_retenido_sobre_causado: pct(retTotal, causado),
                retenciones_ajustadas_a_mano: ajustadas,
                iva_compras: n(iva.iva_compras), iva_alquileres: n(iva.iva_alquileres), iva_total: r2(ivaTotal),
                gasto_pagado: r2(pagado), gasto_causado: r2(causado),
                uvt_vigente: nn(iva.uvt), uvt_anio: nn(iva.uvt_anio)
            },
            series: {
                meses,
                impuestos_por_mes: meses.map(m => ({ mes: m, ...Object.fromEntries(impuestos.map(i => [i, r2(n(imp.find(x => x.mes === m && x.impuesto === i)?.valor))])), total: r2(imp.filter(x => x.mes === m).reduce((s, x) => s + n(x.valor), 0)) })),
                retenciones_por_mes: meses.map(m => ({ mes: m, fuente: r2(n(retMes.find(x => x.mes === m && x.tipo === 'fuente')?.valor)), iva: r2(n(retMes.find(x => x.mes === m && x.tipo === 'iva')?.valor)) }))
            },
            impuestos_aplicados: impuestos.map(i => ({ impuesto: i, total: r2(imp.filter(x => x.impuesto === i).reduce((s, x) => s + n(x.valor), 0)), base: r2(imp.filter(x => x.impuesto === i).reduce((s, x) => s + n(x.base), 0)) })),
            por_cuenta_bancaria: impCuenta.map(c => ({ cuenta: c.cuenta, exenta: Number(c.exenta) === 1, cobros: n(c.cobros), valor: n(c.valor), pct: pct(n(c.valor), totalImp) })),
            retenciones_por_concepto: retConc.map(c => ({ concepto: c.concepto, tipo: c.tipo, retenciones: n(c.retenciones), base: n(c.base), retenido: n(c.retenido), ajustadas: n(c.ajustadas), pct: pct(n(c.retenido), retTotal) })),
            definiciones: {
                impuesto_4x1000: 'Costo real para la empresa: se cobra al mover dinero desde las cuentas bancarias no exentas.',
                retenido: 'Retefuente y reteIVA practicadas a terceros (cuentas por pagar vigentes). No son un gasto de la empresa: se deben declarar y pagar a la DIAN.'
            },
            alertas
        };
    }

    // ======================= RESUMEN EJECUTIVO =======================
    async resumenFinanciero(r: RangoFechas): Promise<any> {
        const ant = rangoAnterior(r);
        const suma = (xs: any[], k = 'valor') => xs.reduce((s, x) => s + n(x[k]), 0);
        const flujo = async (x: RangoFechas) => {
            const [t, c, g, imp, mov, nom, cau] = await Promise.all([
                this.finanzas.ingresosTesoreriaPorMes(x), this.finanzas.cobrosCxcPorMes(x), this.finanzas.gastosCxpPorMes(x),
                this.repo.impuestosAplicadosPorMes(x), this.repo.movimientosPrestamoPorMes(x), this.finanzas.nominaKpis(x), this.repo.causadoPorCategoria(x)
            ]);
            return { ingresos: suma(t) + suma(c), gastos: suma(g), impuestos: suma(imp), intereses: suma(mov.filter(m => m.tipo === 'interes')),
                abonos_prestamos: suma(mov.filter(m => m.tipo === 'abono')), nomina: n(nom.neto), causado: suma(cau, 'causado') };
        };
        const [act, prev, pagos, nomina, cierre] = await Promise.all([
            flujo(r), flujo(ant), this.finanzasSvc.dashboardPagos(r), this.finanzasSvc.dashboardNomina(r),
            this.finanzas.flujoAcumuladoAntesDe(new Date(new Date(`${r.hasta}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10))
        ]);
        const k = pagos.kpis;
        const saldoCaja = n(cierre.ingresos_tesoreria) + n(cierre.cobros_cxc) - n(cierre.gastos_cxp);
        const meses = mesesDelRango(r).length;
        const indicador = (clave: string, nombre: string, valor: number, anterior: number, buenoSi: 'sube' | 'baja' | 'neutral') => {
            const v = variacion(valor, anterior);
            return { clave, nombre, valor: r2(valor), anterior: r2(anterior), variacion_pct: v, tendencia: v === null || Math.abs(v) < 0.5 ? 'igual' : v > 0 ? 'sube' : 'baja', bueno_si: buenoSi };
        };
        const gastoMensual = act.gastos / Math.max(meses, 1);
        const alertas: Alerta[] = [...pagos.alertas, ...nomina.alertas].sort((a, b) => ({ critico: 0, aviso: 1, info: 2 } as any)[a.nivel] - ({ critico: 0, aviso: 1, info: 2 } as any)[b.nivel]).slice(0, 8);

        return {
            rango: r, periodo_anterior: ant, generado_en: new Date().toISOString(),
            indicadores: [
                indicador('ingresos', 'Ingresos (dinero que entró)', act.ingresos, prev.ingresos, 'sube'),
                indicador('gastos_pagados', 'Gastos pagados (dinero que salió)', act.gastos, prev.gastos, 'baja'),
                indicador('flujo_neto', 'Flujo neto de caja', act.ingresos - act.gastos, prev.ingresos - prev.gastos, 'sube'),
                indicador('gasto_causado', 'Gasto causado (obligaciones nuevas)', act.causado, prev.causado, 'baja'),
                indicador('nomina_neta', 'Nómina neta liquidada', act.nomina, prev.nomina, 'neutral'),
                indicador('impuesto_4x1000', 'Impuesto 4x1000', act.impuestos, prev.impuestos, 'baja'),
                indicador('intereses', 'Intereses de préstamos', act.intereses, prev.intereses, 'baja'),
                indicador('abonos_prestamos', 'Abonos a préstamos', act.abonos_prestamos, prev.abonos_prestamos, 'neutral')
            ],
            posicion: {     // foto al día de hoy (salvo saldo_caja, que es al cierre del rango)
                saldo_caja_al_cierre: r2(saldoCaja), por_pagar: k.cxp_saldo, por_pagar_vencido: k.cxp_saldo_vencido, por_cobrar: k.cxc_saldo, por_cobrar_vencido: k.cxc_saldo_vencido,
                deuda_financiera: k.prestamos_saldo, saldos_a_favor: k.saldos_a_favor, anticipos_disponibles: k.anticipos_disponibles
            },
            razones: {
                meses_de_caja: gastoMensual > 0 ? redondear(saldoCaja / gastoMensual, 1) : null,                                   // cuántos meses aguanta la caja con el gasto mensual del rango
                liquidez: n(k.cxp_saldo) > 0 ? redondear((saldoCaja + n(k.cxc_saldo)) / n(k.cxp_saldo), 2) : null,                  // (caja + por cobrar) / por pagar; < 1 = debes más de lo que tienes a la mano
                deuda_financiera_vs_caja: saldoCaja > 0 ? redondear(n(k.prestamos_saldo) / saldoCaja, 2) : null,
                pct_pagado_de_lo_causado: pct(act.gastos, act.causado),
                pct_nomina_del_gasto: pct(act.nomina, act.gastos)
            },
            alertas,
            definiciones: {
                meses_de_caja: 'Saldo de caja al cierre ÷ gasto pagado promedio mensual del rango.',
                liquidez: '(Saldo de caja + por cobrar) ÷ por pagar. Menor a 1 significa que hoy debes más de lo que tienes o te deben.',
                bueno_si: 'Indica en qué dirección es buena la variación (para colorear verde/rojo); "neutral" = no se juzga.'
            }
        };
    }
}
