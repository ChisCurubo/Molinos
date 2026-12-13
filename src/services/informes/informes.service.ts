import { IInformesRepository, RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { IInformesService, Alerta } from '../../ports/informes/service_port/informes.service.interface';

const DIAS_PENDIENTE = 15;
const DIAS_LOTE_EN_PROCESO = 15;

// mysql2 devuelve los DECIMAL como texto: se convierten aquí para que el front reciba números.
export const n = (v: any): number => (v === null || v === undefined || v === '' ? 0 : Number(v));
export const nn = (v: any): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
export const redondear = (v: number | null, d = 2): number | null => (v === null || !Number.isFinite(v) ? null : Number(v.toFixed(d)));
export const dividir = (a: number, b: number, d = 2): number | null => (b > 0 ? redondear(a / b, d) : null);
export const pct = (a: number, b: number): number | null => (b > 0 ? redondear((a / b) * 100, 1) : null);   // 0–100

// Bloque "pagado vs sin pagar" de un concepto (material, flete o agua) a partir de sus filas por estado y por mes.
export function bloquePago(porEstado: any[], porMes: any[], meses: string[], terceros: any[]) {
    const valor = porEstado.reduce((s, e) => s + n(e.valor), 0);
    const pagado = porEstado.reduce((s, e) => s + n(e.pagado), 0);
    const saldo = porEstado.reduce((s, e) => s + n(e.saldo), 0);
    return {
        registros: porEstado.reduce((s, e) => s + n(e.registros), 0),
        valor: redondear(valor, 2), pagado: redondear(pagado, 2), saldo: redondear(saldo, 2),
        pct_pagado: pct(pagado, valor),
        por_estado: porEstado.map(e => ({ estado: e.estado, registros: n(e.registros), valor: n(e.valor), pagado: n(e.pagado), saldo: n(e.saldo) })),
        por_mes: serieMensual(meses, porMes, f => ({ valor: n(f?.valor), pagado: n(f?.pagado), saldo: n(f?.saldo) })),
        mayores_saldos: terceros.map(t => ({ tercero: t.tercero, registros: n(t.registros), valor: n(t.valor), pagado: n(t.pagado), saldo: n(t.saldo) }))
    };
}

// Lista AAAA-MM de todos los meses del rango (para que las gráficas de línea no tengan huecos).
export function mesesDelRango(r: RangoFechas): string[] {
    const [ya, ma] = r.desde.split('-').map(Number);
    const [yb, mb] = r.hasta.split('-').map(Number);
    const meses: string[] = [];
    for (let y = ya, m = ma; y < yb || (y === yb && m <= mb); m === 12 ? (y++, m = 1) : m++) {
        meses.push(`${y}-${String(m).padStart(2, '0')}`);
    }
    return meses;
}

// Une las filas por mes con la lista completa de meses; los meses sin datos quedan en cero.
export function serieMensual(meses: string[], filas: any[], mapear: (f: any | undefined) => Record<string, any>) {
    const porMes = new Map<string, any>(filas.map(f => [f.mes, f]));
    return meses.map(mes => ({ mes, ...mapear(porMes.get(mes)) }));
}

export class InformesService implements IInformesService {
    constructor(private repo: IInformesRepository) {}

    // ======================= MATERIAL Y VIAJES =======================
    async dashboardMaterial(r: RangoFechas): Promise<any> {
        const [k, mes, minas, mineros, tipos, zonas, tenores, estados, inv, viajesEstado, viajesMes, ultimos, sinTenor, pendientes] =
            await Promise.all([
                this.repo.kpisEntradas(r), this.repo.entradasPorMes(r),
                this.repo.topMinas(r, 10), this.repo.topMineros(r, 10),
                this.repo.entradasPorTipoMaterial(r), this.repo.entradasPorZona(r),
                this.repo.distribucionTenor(r), this.repo.entradasPorEstado(r),
                this.repo.inventarioLotesPorEstado(),
                this.repo.viajesPorEstado(r), this.repo.viajesPorMes(r), this.repo.ultimosViajes(r, 8),
                this.repo.contarEntradasSinTenor(r), this.repo.contarEntradasPendientesViejas(DIAS_PENDIENTE)
            ]);

        const meses = mesesDelRango(r);
        const [pmE, pmM, pmT, pfE, pfM, pfT, paE, paM, paT, sinCxp, crudo, antig, kLotes, envios] = await Promise.all([
            this.repo.pagosPorEstado('material', r), this.repo.pagosPorMes('material', r), this.repo.saldoPorTercero('material', r, 10),
            this.repo.pagosPorEstado('flete', r),    this.repo.pagosPorMes('flete', r),    this.repo.saldoPorTercero('flete', r, 10),
            this.repo.pagosPorEstado('agua', r),     this.repo.pagosPorMes('agua', r),     this.repo.saldoPorTercero('agua', r, 10),
            this.repo.contarEntradasSinCuentaPorPagar(r),
            this.repo.embudoMaterialCrudo(r), this.repo.antiguedadSinProcesar(),
            this.repo.kpisLotes(r), this.repo.concentradoEnViajes(r)
        ]);
        const pagos = {
            material: bloquePago(pmE, pmM, meses, pmT),   // lo que se le paga a los mineros por el material
            flete: bloquePago(pfE, pfM, meses, pfT),      // flete de las volquetas (neto de ACPM)
            agua: bloquePago(paE, paM, meses, paT),
            entradas_sin_cuenta_por_pagar: sinCxp         // entradas del rango a las que aún no se les generó la cuenta de material
        };
        const recibido = n(crudo.recibido), procesado = n(crudo.procesado), sinProcesar = n(crudo.sin_procesar);
        const destino = this.destinoConcentrado(kLotes, envios);
        const embudo = {
            crudo: {
                entradas: n(crudo.entradas), entradas_sin_lote: n(crudo.entradas_sin_lote),
                entradas_sin_valorar: n(crudo.entradas_sin_valorar), sin_valorar_ton_seco_estimado: redondear(n(crudo.sin_valorar), 4),
                recibido_ton_seco: redondear(recibido, 4), procesado_ton_seco: redondear(procesado, 4), sin_procesar_ton_seco: redondear(sinProcesar, 4),
                pct_procesado: pct(procesado, recibido), pct_sin_procesar: pct(sinProcesar, recibido)
            },
            antiguedad_sin_procesar: antig.map(a => ({ rango: a.rango, entradas: n(a.entradas), ton_secas: redondear(n(a.ton_secas), 4) })),   // foto de hoy
            concentrado: destino
        };
        const ton = n(k.ton_secas);
        const viajes = viajesEstado.map(v => ({
            estado: v.estado, viajes: n(v.viajes), total_viaje: n(v.total_viaje),
            maquila: n(v.maquila), gramos_au_venta: n(v.gramos_au_venta)
        }));
        const invMapeado = inv.map(i => ({
            condicion: i.condicion, estado: i.estado, lotes: n(i.lotes),
            ton_iniciales: n(i.ton_iniciales), ton_disponibles: n(i.ton_disponibles)
        }));
        const stock = (cond: string) => redondear(invMapeado
            .filter(i => i.condicion === cond && i.estado !== 'agotado')
            .reduce((s, i) => s + i.ton_disponibles, 0), 4);

        const alertas: Alerta[] = [];
        if (sinTenor > 0) alertas.push({ nivel: 'aviso', codigo: 'ENTRADAS_SIN_TENOR', cantidad: sinTenor,
            mensaje: `${sinTenor} entrada(s) del rango no tienen tenor: no se pueden tasar ni entran al promedio` });
        if (pendientes > 0) alertas.push({ nivel: 'aviso', codigo: 'ENTRADAS_PENDIENTES_VIEJAS', cantidad: pendientes,
            mensaje: `${pendientes} entrada(s) llevan más de ${DIAS_PENDIENTE} días en estado pendiente` });
        if (n(k.entradas_sin_valorar) > 0) alertas.push({ nivel: 'info', codigo: 'ENTRADAS_SIN_VALORAR', cantidad: n(k.entradas_sin_valorar), mensaje: `${n(k.entradas_sin_valorar)} entrada(s) (${redondear(n(k.ton_humedas_sin_valorar), 1)} t húmedas) llegaron pero aún no se valoran (sin tenor ni humedad): no suman en toneladas secas ni en valor, pero sí en el embudo` });
        if (sinCxp > 0) alertas.push({ nivel: 'aviso', codigo: 'ENTRADAS_SIN_CUENTA_POR_PAGAR', cantidad: sinCxp,
            mensaje: `${sinCxp} entrada(s) del rango no tienen cuenta por pagar del material: no aparecen en tesorería` });
        if (embudo.crudo.pct_sin_procesar !== null && embudo.crudo.pct_sin_procesar >= 20) alertas.push({ nivel: 'info', codigo: 'MATERIAL_CRUDO_SIN_PROCESAR',
            cantidad: n(crudo.entradas_sin_lote), mensaje: `${embudo.crudo.pct_sin_procesar} % del material recibido en el rango (${redondear(sinProcesar, 1)} t secas) aún no está en ningún lote` });
        if (n(destino.en_viaje_armado_ton_seco) > 0) alertas.push({ nivel: 'info', codigo: 'CONCENTRADO_EN_VIAJE_SIN_DESPACHAR', cantidad: n(envios.viajes_armados_sin_despachar),
            mensaje: `${destino.en_viaje_armado_ton_seco} t de concentrado están en ${n(envios.viajes_armados_sin_despachar)} viaje(s) armado(s) que no se han despachado` });

        return {
            rango: r,
            generado_en: new Date().toISOString(),
            kpis: {
                entradas: n(k.entradas),
                entradas_sin_valorar: n(k.entradas_sin_valorar),
                ton_humedas_sin_valorar: redondear(n(k.ton_humedas_sin_valorar), 4),
                minas_activas: n(k.minas_activas),
                ton_humedas: redondear(n(k.ton_humedas), 4),
                ton_secas: redondear(ton, 4),
                gramos_au: redondear(n(k.gramos_au), 2),
                tenor_ponderado: redondear(nn(k.tenor_ponderado), 4),
                humedad_promedio: redondear(nn(k.humedad_promedio), 4),
                valor_material: n(k.valor_material),
                costos_operativos: n(k.costos_operativos),
                excedente: n(k.excedente),
                total_material: n(k.total_material),
                valor_por_ton_seca: dividir(n(k.valor_material), ton),
                stock_humedo_ton: stock('Humedo'),
                stock_seco_ton: stock('Seco'),
                viajes: viajes.reduce((s, v) => s + v.viajes, 0),
                viajes_despachados: viajes.filter(v => v.estado === 'despachado').reduce((s, v) => s + v.viajes, 0)
            },
            series: {
                entradas_por_mes: serieMensual(meses, mes, f => ({
                    entradas: n(f?.entradas), ton_secas: redondear(n(f?.ton_secas), 4), ton_humedas: redondear(n(f?.ton_humedas), 4),
                    gramos_au: redondear(n(f?.gramos_au), 2), tenor_ponderado: redondear(nn(f?.tenor_ponderado), 4),
                    valor_material: n(f?.valor_material)
                })),
                viajes_por_mes: serieMensual(meses, viajesMes, f => ({
                    viajes: n(f?.viajes), total_viaje: n(f?.total_viaje), maquila: n(f?.maquila), gramos_au_venta: redondear(n(f?.gramos_au_venta), 4)
                }))
            },
            rankings: {
                top_minas: minas.map(m => ({ ...m, entradas: n(m.entradas), ton_secas: redondear(n(m.ton_secas), 4),
                    tenor_ponderado: redondear(nn(m.tenor_ponderado), 4), gramos_au: redondear(n(m.gramos_au), 2), valor_material: n(m.valor_material) })),
                top_mineros: mineros.map(m => ({ ...m, entradas: n(m.entradas), minas: n(m.minas), ton_secas: redondear(n(m.ton_secas), 4),
                    tenor_ponderado: redondear(nn(m.tenor_ponderado), 4), gramos_au: redondear(n(m.gramos_au), 2), valor_material: n(m.valor_material) }))
            },
            distribuciones: {
                por_tipo_material: tipos.map(t => ({ tipo_material: t.tipo_material, entradas: n(t.entradas),
                    ton_secas: redondear(n(t.ton_secas), 4), tenor_ponderado: redondear(nn(t.tenor_ponderado), 4) })),
                por_zona: zonas.map(z => ({ zona: z.zona, entradas: n(z.entradas), ton_secas: redondear(n(z.ton_secas), 4), flete: n(z.flete) })),
                por_tenor: tenores.map(t => ({ rango: t.rango, entradas: n(t.entradas), ton_secas: redondear(n(t.ton_secas), 4) })),
                entradas_por_estado: estados.map(e => ({ estado: e.estado, entradas: n(e.entradas), ton_secas: redondear(n(e.ton_secas), 4) })),
                viajes_por_estado: viajes,
                inventario_lotes: invMapeado
            },
            pagos,
            embudo,
            ultimos_viajes: ultimos.map(v => ({ ...v, total_viaje: nn(v.total_viaje), maquila: nn(v.maquila),
                au_promedio_compra: nn(v.au_promedio_compra), tenor_au_venta: nn(v.tenor_au_venta), total_grs_au_venta: nn(v.total_grs_au_venta) })),
            alertas
        };
    }

    // A dónde fue a parar el concentrado de los lotes del rango: despachado, en un viaje armado que no ha salido, o sin viaje (canoa).
    // `producido` es lo que dicen los lotes; los tres destinos salen de fuentes distintas (líneas de viaje y saldo del lote), por eso
    // se devuelve también `diferencia` (producido − destinos): merma, remanentes y lotes aún abiertos.
    private destinoConcentrado(kLotes: any, envios: any) {
        const producido = n(kLotes.ton_concentrado_seco);
        const despachado = n(envios.despachado), armado = n(envios.en_viaje_armado), sinViaje = n(kLotes.ton_disponibles);
        return {
            producido_ton_seco: redondear(producido, 4),
            despachado_ton_seco: redondear(despachado, 4),
            en_viaje_armado_ton_seco: redondear(armado, 4),
            sin_viaje_ton_seco: redondear(sinViaje, 4),
            diferencia_ton_seco: redondear(producido - despachado - armado - sinViaje, 4),
            pct_despachado: pct(despachado, producido),
            pct_en_viaje_armado: pct(armado, producido),
            pct_sin_viaje: pct(sinViaje, producido)
        };
    }

    // ======================= PROCESAMIENTO Y ANÁLISIS =======================
    async dashboardProcesamiento(r: RangoFechas): Promise<any> {
        const [k, estados, mes, procesos, recientes, porTipo, anaMes, labs, pendPago, viejos, envios] = await Promise.all([
            this.repo.kpisLotes(r), this.repo.lotesPorEstado(), this.repo.lotesPorMes(r), this.repo.procesosUsados(r),
            this.repo.lotesRecientes(r, 10), this.repo.analisisPorTipo(r), this.repo.analisisPorMes(r),
            this.repo.analisisPorLaboratorio(r), this.repo.analisisPendientesDePago(),
            this.repo.contarLotesEnProcesoViejos(DIAS_LOTE_EN_PROCESO), this.repo.concentradoEnViajes(r)
        ]);

        const meses = mesesDelRango(r);
        const procesadas = n(k.ton_procesadas);
        const concentrado = n(k.ton_concentrado_seco);
        const maquila = n(k.maquila_total);
        const totalAnalisis = porTipo.reduce((s, t) => s + n(t.analisis), 0);

        const alertas: Alerta[] = [];
        if (viejos > 0) alertas.push({ nivel: 'aviso', codigo: 'LOTES_EN_PROCESO_VIEJOS', cantidad: viejos,
            mensaje: `${viejos} lote(s) llevan más de ${DIAS_LOTE_EN_PROCESO} días en proceso sin cerrarse` });
        if (n(pendPago.analisis) > 0) alertas.push({ nivel: 'info', codigo: 'ANALISIS_SIN_PAGAR', cantidad: n(pendPago.analisis),
            mensaje: `${n(pendPago.analisis)} análisis de laboratorio sin pagar por $${n(pendPago.valor).toLocaleString('es-CO')}` });
        if (n(k.merma_au) > 0) alertas.push({ nivel: 'info', codigo: 'MERMA_AU', cantidad: n(k.lotes),
            mensaje: `Merma de Au en el rango: ${redondear(n(k.merma_au), 2)} g` });

        return {
            rango: r,
            generado_en: new Date().toISOString(),
            kpis: {
                lotes: n(k.lotes),
                ton_procesadas: redondear(procesadas, 4),
                ton_concentrado_seco: redondear(concentrado, 4),
                ton_concentrado_humedo: redondear(n(k.ton_concentrado_humedo), 4),
                ton_disponibles_canoa: redondear(n(k.ton_disponibles), 4),
                relacion_concentracion: dividir(procesadas, concentrado),   // ton de material por ton de concentrado
                maquila_total: maquila,
                maquila_por_ton_concentrado: dividir(maquila, concentrado),
                merma_au_g: redondear(n(k.merma_au), 4),
                merma_ag_g: redondear(n(k.merma_ag), 4),
                humedad_promedio: redondear(nn(k.humedad_promedio), 4),
                analisis: totalAnalisis,
                costo_analisis: porTipo.reduce((s, t) => s + n(t.costo), 0),
                analisis_sin_pagar: n(pendPago.analisis),
                valor_analisis_sin_pagar: n(pendPago.valor)
            },
            series: {
                lotes_por_mes: serieMensual(meses, mes, f => ({
                    lotes: n(f?.lotes), ton_procesadas: redondear(n(f?.ton_procesadas), 4),
                    ton_concentrado_seco: redondear(n(f?.ton_concentrado_seco), 4), maquila_total: n(f?.maquila_total),
                    merma_au: redondear(n(f?.merma_au), 4)
                })),
                analisis_por_mes: serieMensual(meses, anaMes, f => ({
                    analisis: n(f?.analisis), au_cabeza_promedio: redondear(nn(f?.au_cabeza_promedio), 4),
                    au_concentrado_promedio: redondear(nn(f?.au_concentrado_promedio), 4), costo: n(f?.costo)
                }))
            },
            distribuciones: {
                lotes_por_estado: estados.map(e => ({ estado: e.estado, lotes: n(e.lotes),
                    ton_concentrado_seco: redondear(n(e.ton_concentrado_seco), 4), ton_disponibles: redondear(n(e.ton_disponibles), 4) })),
                destino_concentrado: this.destinoConcentrado(k, envios),
                procesos_usados: { molienda: n(procesos.molienda), flotacion: n(procesos.flotacion), relave: n(procesos.relave), filtroprensa: n(procesos.filtroprensa) },
                analisis_por_tipo: porTipo.map(t => ({ tipo: t.tipo, analisis: n(t.analisis),
                    au_gr_x_ton_promedio: redondear(nn(t.au_gr_x_ton_promedio), 4), au_concentrado_promedio: redondear(nn(t.au_concentrado_promedio), 4),
                    ag_gr_x_ton_promedio: redondear(nn(t.ag_gr_x_ton_promedio), 4), costo: n(t.costo) })),
                analisis_por_laboratorio: labs.map(l => ({ laboratorio: l.laboratorio, analisis: n(l.analisis), costo: n(l.costo) }))
            },
            lotes_recientes: recientes.map(l => ({ ...l,
                material_seco_procesado: nn(l.material_seco_procesado), toneladas_seco: nn(l.toneladas_seco),
                toneladas_disponibles: nn(l.toneladas_disponibles), maquila_total: nn(l.maquila_total),
                merma_au: n(l.merma_au), merma_ag: n(l.merma_ag),
                hizo_molienda: !!l.hizo_molienda, hizo_flotacion: !!l.hizo_flotacion, hizo_relave: !!l.hizo_relave, hizo_filtroprensa: !!l.hizo_filtroprensa })),
            alertas
        };
    }
}
