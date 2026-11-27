import { FiltrosReporte, IReporteRepository, IReporteService, ModoMaquila } from '../../ports/material/reporte.interface';
import { AppError } from '../../errors/app-error';

const n = (x: any): number => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
const r2 = (x: number): number => Math.round(x * 100) / 100;
const r4 = (x: number): number => Math.round(x * 10000) / 10000;
const div = (a: number, b: number): number => (b > 0 ? a / b : 0);
// La humedad se guarda como fracción (0.15); si llegara como porcentaje (15) se normaliza.
const hum = (x: any): number => { const h = n(x); return h > 1 ? h / 100 : h; };

/**
 * Reporte de Viaje (INF + COSTEO + DETALLADOS). Solo lectura: todo se calcula al consultar.
 *
 * Regla anti doble conteo: cada viaje se carga SOLO con lo que vende él.
 *   D (denominador del lote) = concentrado seco vendido en todos los viajes + concentrado seco que queda
 *   costo/t = costo del lote / D          maquila/t = maquila del lote / D
 *   costo del viaje = costo/t × concentrado vendido en ese viaje
 * El saldo (lo que queda) nunca se arrastra como costo: queda en stock. Así la suma de los
 * viajes de un mes jamás supera el costo del lote.
 *
 * Maquila/valor: modo 'proporcional' (default, calculado aquí) o 'guardada' (lo persistido en
 * viaje_material, que cobra la maquila completa en la primera línea del lote). Solo cambia el reporte.
 * Las líneas es_remanente se excluyen de los totales y se listan aparte.
 */
export class ReporteService implements IReporteService {
    constructor(private repo: IReporteRepository) {}

    // ---------------------------------------------------------------- contexto por lote
    private async cargarContexto(idLotes: number[], idMinero?: number) {
        const [lotes, lineas, aportes, analisis] = await Promise.all([
            this.repo.obtenerLotes(idLotes),
            this.repo.obtenerLineasDeLotes(idLotes),
            this.repo.obtenerAportesDeLotes(idLotes),
            this.repo.obtenerAnalisisConcentrado(idLotes)
        ]);
        const ctx = new Map<number, any>();
        for (const lote of lotes) {
            const id = Number(lote.id);
            const lns = lineas.filter(l => Number(l.id_lote) === id);
            const apsTodos = aportes.filter(a => Number(a.id_lote) === id);
            // Con filtro por minero: solo sus volquetas cuentan para costo, excedente y gramos comprados.
            const aps = idMinero ? apsTodos.filter(a => Number(a.id_minero) === idMinero) : apsTodos;
            const ans = analisis.filter(a => Number(a.id_lote) === id);
            const oficial = ans[0] ?? null; // el más reciente (misma regla que asignarLoteAViajeTx)

            const vendidos = lns.filter(l => !Number(l.es_remanente));
            const vendidoSeco = vendidos.reduce((s, l) => s + n(l.concentrado_seco), 0);
            const vendidoAu = vendidos.reduce((s, l) => s + n(l.total_grs_au_venta), 0);
            const vendidoAg = vendidos.reduce((s, l) => s + n(l.total_grs_ag_venta), 0);
            const disponibleSeco = n(lote.toneladas_disponibles) * (1 - hum(lote.porcentaje_humedad));
            let D = vendidoSeco + disponibleSeco;
            if (D <= 0) D = n(lote.toneladas_seco);

            let materialTotal = 0, excedenteTotal = 0, primarioSeco = 0, gramosComprados = 0;
            for (const a of aps) {
                const seco = n(a.toneladas_seco_aportadas);
                const fr = div(seco, n(a.total_material_seco));
                materialTotal += (n(a.precio_total) + n(a.total_costos_operativos)) * fr;
                excedenteTotal += n(a.excedente_calculado) * fr;
                primarioSeco += seco;
                gramosComprados += n(a.tenor) * seco;
            }
            // Parte del minero en el lote = su material seco / el material seco total del lote.
            // El concentrado, los gramos y la maquila se le atribuyen en esa proporción
            // (igual que procesamiento_material.concentrado_proporcional).
            const primarioTotal = apsTodos.reduce((t, a) => t + n(a.toneladas_seco_aportadas), 0);
            const parte = idMinero ? div(primarioSeco, primarioTotal) : 1;
            const tenorAu = oficial ? n(oficial.au_gr_x_ton) : 0;
            const tenorAg = oficial ? n(oficial.ag_gr_x_ton) : 0;
            const vendidoAuP = vendidoAu * parte, vendidoAgP = vendidoAg * parte;
            const quedaAu = disponibleSeco * tenorAu * parte;
            const mermaAu = gramosComprados - vendidoAuP - quedaAu;
            const maquilaLote = n(lote.maquila_total) * parte;

            ctx.set(id, {
                lote, aportes: aps, analisisOficial: oficial, otrosAnalisis: ans.slice(1),
                lineas: lns, D, parte, sinOrigen: apsTodos.length === 0, vendidoSeco, disponibleSeco, saldoSeco: disponibleSeco * parte, primarioSeco, gramosComprados,
                materialTotal, excedenteTotal,
                maquilaTotal: maquilaLote,
                costoPorT: div(materialTotal, D), maquilaPorT: div(maquilaLote, D),
                excedentePorT: div(excedenteTotal, D), primarioPorT: div(primarioSeco, D),
                compradosPorT: div(gramosComprados, D),
                quedaAu, quedaAg: disponibleSeco * tenorAg * parte,
                vendidoAu: vendidoAuP, vendidoAg: vendidoAgP, mermaAu,
                pctMermaAu: gramosComprados > 0 ? (mermaAu / gramosComprados) * 100 : 0
            });
        }
        return ctx;
    }

    // ---------------------------------------------------------------- una línea de viaje ya calculada
    private calcularLinea(l: any, c: any, modo: ModoMaquila) {
        const p = c.parte;                       // 1 sin filtro por minero
        const vendido = n(l.concentrado_seco);   // concentrado de la línea completa
        const grsAu = n(l.total_grs_au_venta) * p, grsAg = n(l.total_grs_ag_venta) * p;
        const valorProp = r2(c.costoPorT * vendido), maquilaProp = r2(c.maquilaPorT * vendido);
        const valor = modo === 'guardada' ? n(l.valor_total_con_gastos) * p : valorProp;
        const maquila = modo === 'guardada' ? n(l.costo_maquila) * p : maquilaProp;
        const comprados = c.compradosPorT * vendido;
        const merma = comprados - grsAu;
        return {
            id_linea: l.id_linea, id_lote: c.lote.id, codigo_lote: c.lote.codigo, estado_lote: c.lote.estado,
            numero_analisis: c.analisisOficial?.numero_analisis ?? null,
            laboratorio: c.analisisOficial?.laboratorio ?? null,
            ton_humedas: r4(n(l.total_concentrado_humedo) * p),
            humedad: n(l.porcentaje_humedad),
            ton_secas: r4(vendido * p),
            au_gr_t: n(l.tenor_au_venta), ag_gr_t: n(l.tenor_ag),
            gramos_au: r4(grsAu), gramos_ag: r4(grsAg),
            material_primario_t: r4(c.primarioPorT * vendido),
            au_promedio_compra: l.au_promedio_compra === null ? null : n(l.au_promedio_compra),
            valor_con_gastos: valor, valor_con_gastos_guardado: r2(n(l.valor_total_con_gastos) * p), valor_con_gastos_proporcional: valorProp,
            excedente: r2(c.excedentePorT * vendido),
            maquila, maquila_guardada: r2(n(l.costo_maquila) * p), maquila_proporcional: maquilaProp,
            total: r2(valor + maquila),
            gramos_comprados: r4(comprados), merma_au: r4(merma),
            pct_merma_au: comprados > 0 ? r4((merma / comprados) * 100) : 0
        };
    }

    // ---------------------------------------------------------------- un viaje
    private armarViaje(viaje: any, lineasViaje: any[], ctx: Map<number, any>, peso: any, modo: ModoMaquila) {
        const advertencias: string[] = [];
        const filas: any[] = [], remanentes: any[] = [];
        for (const l of lineasViaje) {
            const c = ctx.get(Number(l.id_lote));
            if (!c) { advertencias.push(`La línea ${l.id_linea} no tiene lote asociado: no se incluye en el reporte`); continue; }
            if (c.parte <= 0) continue; // el minero filtrado no aportó a este lote
            if (Number(l.es_remanente)) {
                remanentes.push({ id_linea: l.id_linea, codigo_lote: c.lote.codigo, id_viaje_origen: l.id_viaje_origen,
                    ton_secas: r4(n(l.concentrado_seco)), gramos_au: r4(n(l.total_grs_au_venta)), gramos_ag: r4(n(l.total_grs_ag_venta)) });
                continue;
            }
            const f = this.calcularLinea(l, c, modo);
            if (c.sinOrigen) advertencias.push(`El lote ${c.lote.codigo} no tiene material de origen vinculado: sin costo de material y sus gramos no se atribuyen a ningún minero`);
            if (!c.analisisOficial) advertencias.push(`El lote ${c.lote.codigo} no tiene análisis de concentrado: tenores y gramos en 0`);
            if (c.lote.estado === 'en_proceso') advertencias.push(`El lote ${c.lote.codigo} sigue en proceso: costos provisionales`);
            if (f.gramos_comprados > 0 && f.merma_au < -0.01 * f.gramos_comprados) {
                advertencias.push(`El lote ${c.lote.codigo} vendió más Au del que se compró (merma negativa): revisa el análisis del concentrado o los tenores de las volquetas`);
            }
            filas.push(f);
        }
        if (remanentes.length) advertencias.push(`${remanentes.length} línea(s) remanente excluidas de los totales (no se cuentan dos veces)`);

        const sum = (k: string) => filas.reduce((s, f) => s + n(f[k]), 0);
        const secas = sum('ton_secas'), grsAu = sum('gramos_au'), grsAg = sum('gramos_ag');
        const material = sum('valor_con_gastos'), maquila = sum('maquila');
        const comprados = sum('gramos_comprados');

        const pesoOk = peso ? {
            peso_neto: n(peso.peso_neto), peso_seco: n(peso.peso_seco),
            au: n(peso.tenor_inicial_sgs_au), ag: n(peso.tenor_inicial_sgs_ag)
        } : null;
        const planta = {
            laboratorios: [...new Set(filas.map(f => f.laboratorio).filter(Boolean))],
            peso_humedo: r4(sum('ton_humedas')), peso_seco: r4(secas),
            au: r4(div(grsAu, secas)), ag: r4(div(grsAg, secas))
        };
        const dif = (a: number, b: number) => ({ valor: r4(a - b), pct: b ? r4(((a - b) / b) * 100) : null });
        const lotesVistos = new Set<number>();
        let saldoSeco = 0, saldoAu = 0;
        for (const f of filas) {
            if (lotesVistos.has(f.id_lote)) continue;
            lotesVistos.add(f.id_lote);
            const c = ctx.get(Number(f.id_lote));
            saldoSeco += c.saldoSeco; saldoAu += c.quedaAu;
        }

        return {
            viaje: { id: viaje.id, numero_viaje: viaje.numero_viaje, fecha: viaje.fecha, estado: viaje.estado },
            inf: {
                lotes: filas.map(f => ({
                    codigo_lote: f.codigo_lote, numero_analisis: f.numero_analisis, laboratorio: f.laboratorio,
                    ton_humedas: f.ton_humedas, humedad: f.humedad, ton_secas: f.ton_secas,
                    au_gr_t: f.au_gr_t, ag_gr_t: f.ag_gr_t, gramos_au: f.gramos_au, gramos_ag: f.gramos_ag
                })),
                promedio_ponderado: { au_gr_t: planta.au, ag_gr_t: planta.ag },
                totales: { ton_humedas: planta.peso_humedo, ton_secas: planta.peso_seco, gramos_au: r4(grsAu), gramos_ag: r4(grsAg) },
                planta_vs_sgs: {
                    planta, sgs: pesoOk,
                    diferencia: pesoOk ? {
                        peso: dif(planta.peso_seco, pesoOk.peso_seco), au: dif(planta.au, pesoOk.au), ag: dif(planta.ag, pesoOk.ag)
                    } : null
                },
                conciliacion: {
                    gramos_au_comprados: r4(comprados), gramos_au_vendidos: r4(grsAu),
                    merma_au: r4(comprados - grsAu),
                    pct_merma_au: comprados > 0 ? r4(((comprados - grsAu) / comprados) * 100) : 0,
                    pct_recuperacion_au: comprados > 0 ? r4((grsAu / comprados) * 100) : 0,
                    saldo_lotes: { ton_secas: r4(saldoSeco), gramos_au: r4(saldoAu) }
                }
            },
            costeo: {
                modo_maquila: modo,
                filas: filas.map(f => ({
                    codigo_lote: f.codigo_lote, material_primario_t: f.material_primario_t, concentrado_t: f.ton_secas,
                    valor_con_gastos: f.valor_con_gastos, excedente: f.excedente,
                    au_promedio_compra: f.au_promedio_compra, tenor_au_venta: f.au_gr_t, gramos_au_venta: f.gramos_au,
                    maquila: f.maquila, total: f.total
                })),
                totales: {
                    material_primario_t: r4(sum('material_primario_t')), concentrado_t: r4(secas),
                    valor_con_gastos: r2(material), excedente: r2(sum('excedente')),
                    maquila: r2(maquila), total_viaje: r2(material + maquila),
                    gramos_au_venta: r4(grsAu), gramos_ag_venta: r4(grsAg)
                }
            },
            remanentes,
            advertencias: [...new Set(advertencias)],
            _filas: filas
        };
    }

    // ---------------------------------------------------------------- DETALLADO de un lote
    private armarDetalladoLote(c: any, modo: ModoMaquila) {
        const volquetas = c.aportes.map((a: any) => {
            const peso = n(a.peso_llegada_planta);
            const tonHum = peso * hum(a.porcentaje_humedad);
            const tonSeca = peso - tonHum;
            const gramos = tonSeca * n(a.tenor);
            const precioTotal = n(a.precio_total) || gramos * n(a.precio_por_gramo);
            const exced = n(a.excedente_calculado), flete = n(a.costo_volqueta);
            const cargue = n(a.costo_cargue), pesada = n(a.costo_bascula);
            return {
                numero_volqueta: a.numero_volqueta, fecha: a.fecha_llegada, minero: a.minero, mina: a.mina,
                peso: r4(peso), humedad: hum(a.porcentaje_humedad), ton_humedad: r4(tonHum), ton_seca: r4(tonSeca),
                tenor: n(a.tenor), gramos: r4(gramos), precio_por_gramo: n(a.precio_por_gramo),
                precio_total: r2(precioTotal), excedente: r2(exced), flete: r2(flete), cargue: r2(cargue), pesada: r2(pesada),
                total_material: r2(precioTotal + exced + flete + cargue + pesada),
                fraccion_en_lote: r4(div(n(a.toneladas_seco_aportadas), tonSeca))
            };
        });
        const tot = (k: string) => volquetas.reduce((s: number, v: any) => s + n(v[k]), 0);

        const reparto = c.lineas.map((l: any) => {
            const rem = !!Number(l.es_remanente);
            if (rem) return { id_linea: l.id_linea, viaje: l.numero_viaje, fecha: l.fecha_viaje, es_remanente: true,
                vendido_t: r4(n(l.concentrado_seco) * c.parte), gramos_au: r4(n(l.total_grs_au_venta) * c.parte) };
            const f = this.calcularLinea({ ...l, porcentaje_humedad: c.lote.porcentaje_humedad }, c, modo);
            return { id_linea: l.id_linea, viaje: l.numero_viaje, id_viaje: l.id_viaje, fecha: l.fecha_viaje, es_remanente: false,
                vendido_t: f.ton_secas, costo: f.valor_con_gastos, maquila: f.maquila, total: f.total,
                gramos_au: f.gramos_au, gramos_ag: f.gramos_ag,
                gramos_comprados: f.gramos_comprados, merma_au: f.merma_au, pct_merma_au: f.pct_merma_au };
        });

        return {
            lote: { id: c.lote.id, codigo: c.lote.codigo, estado: c.lote.estado, humedad: n(c.lote.porcentaje_humedad),
                    ton_secas: n(c.lote.toneladas_seco), ton_humedas: n(c.lote.toneladas_humedo) },
            analisis: c.analisisOficial ? { numero_analisis: c.analisisOficial.numero_analisis, laboratorio: c.analisisOficial.laboratorio,
                au_gr_t: n(c.analisisOficial.au_gr_x_ton), ag_gr_t: n(c.analisisOficial.ag_gr_x_ton) } : null,
            otros_analisis: c.otrosAnalisis.map((a: any) => ({ numero_analisis: a.numero_analisis, laboratorio: a.laboratorio,
                au_gr_t: n(a.au_gr_x_ton), ag_gr_t: n(a.ag_gr_x_ton) })),
            volquetas,
            totales_volquetas: {
                peso: r4(tot('peso')), ton_seca: r4(tot('ton_seca')), gramos: r4(tot('gramos')),
                precio_total: r2(tot('precio_total')), excedente: r2(tot('excedente')), flete: r2(tot('flete')),
                cargue: r2(tot('cargue')), pesada: r2(tot('pesada')), total_material: r2(tot('total_material'))
            },
            parametros_reparto: {
                denominador_concentrado_t: r4(c.D), parte_minero: r4(c.parte), vendido_t: r4(c.vendidoSeco * c.parte), queda_t: r4(c.saldoSeco),
                material_primario_seco_t: r4(c.primarioSeco),
                material_primario_por_t_concentrado: r4(c.primarioPorT),
                costo_material_lote: r2(c.materialTotal), costo_por_t_concentrado: r2(c.costoPorT),
                maquila_lote: r2(c.maquilaTotal), maquila_por_t_concentrado: r2(c.maquilaPorT)
            },
            reparto,
            saldo: { ton_secas: r4(c.saldoSeco), gramos_au: r4(c.quedaAu), gramos_ag: r4(c.quedaAg) },
            merma: {
                gramos_au_comprados: r4(c.gramosComprados), gramos_au_vendidos: r4(c.vendidoAu), gramos_au_quedan: r4(c.quedaAu),
                merma_au: r4(c.mermaAu), pct_merma_au: r4(c.pctMermaAu),
                merma_au_manual_registrada: n(c.lote.merma_au), merma_ag_manual_registrada: n(c.lote.merma_ag)
            }
        };
    }

    // ---------------------------------------------------------------- API
    private modo(f?: FiltrosReporte): ModoMaquila {
        const m = f?.maquila ?? 'proporcional';
        if (m !== 'proporcional' && m !== 'guardada') throw AppError.validacion("maquila debe ser 'proporcional' o 'guardada'");
        return m;
    }

    async reporteViajes(f: FiltrosReporte): Promise<any> {
        const modo = this.modo(f);
        if (!f.ids?.length && !f.desde && !f.hasta) {
            throw AppError.validacion('Indica ids de viajes o un rango desde/hasta (un mes: desde=2026-08-01&hasta=2026-08-31)');
        }
        const viajes = await this.repo.listarViajes(f);
        if (f.ids?.length && !f.id_minero) {
            const hallados = new Set(viajes.map(v => Number(v.id)));
            const faltan = f.ids.filter(i => !hallados.has(i));
            if (faltan.length) throw AppError.noEncontrado(`Viaje(s) no encontrado(s): ${faltan.join(', ')}`);
        }
        const idViajes = viajes.map(v => Number(v.id));
        const lineas = await this.repo.obtenerLineasDeViajes(idViajes);
        const idLotes = [...new Set(lineas.map(l => Number(l.id_lote)).filter(Boolean))];
        const [ctx, pesos] = await Promise.all([this.cargarContexto(idLotes, f.id_minero), this.repo.obtenerPesoFinalDeViajes(idViajes)]);

        const reportes = viajes.map(v => this.armarViaje(
            v, lineas.filter(l => Number(l.id_viaje) === Number(v.id)), ctx,
            pesos.find(p => Number(p.id_viaje) === Number(v.id)) ?? null, modo))
            // Con filtro por minero se omiten los viajes donde no aportó nada.
            .filter(r => !f.id_minero || r._filas.length > 0);

        const filasTodas = reportes.flatMap(r => r._filas);
        const sum = (k: string) => filasTodas.reduce((s, x) => s + n(x[k]), 0);
        const secas = sum('ton_secas'), grsAu = sum('gramos_au'), grsAg = sum('gramos_ag');
        const material = sum('valor_con_gastos'), maquila = sum('maquila'), comprados = sum('gramos_comprados');

        const limpios = reportes.map(({ _filas, ...resto }) => resto);
        return {
            filtros: { ids: f.ids ?? null, desde: f.desde ?? null, hasta: f.hasta ?? null, id_minero: f.id_minero ?? null, maquila: modo },
            total_viajes: limpios.length,
            consolidado: {
                inf: {
                    totales: { ton_humedas: r4(sum('ton_humedas')), ton_secas: r4(secas), gramos_au: r4(grsAu), gramos_ag: r4(grsAg) },
                    promedio_ponderado: { au_gr_t: r4(div(grsAu, secas)), ag_gr_t: r4(div(grsAg, secas)) },
                    conciliacion: {
                        gramos_au_comprados: r4(comprados), gramos_au_vendidos: r4(grsAu), merma_au: r4(comprados - grsAu),
                        pct_merma_au: comprados > 0 ? r4(((comprados - grsAu) / comprados) * 100) : 0,
                        pct_recuperacion_au: comprados > 0 ? r4((grsAu / comprados) * 100) : 0
                    }
                },
                costeo: {
                    modo_maquila: modo, material_primario_t: r4(sum('material_primario_t')), concentrado_t: r4(secas),
                    valor_con_gastos: r2(material), excedente: r2(sum('excedente')), maquila: r2(maquila),
                    total: r2(material + maquila), gramos_au_venta: r4(grsAu), gramos_ag_venta: r4(grsAg)
                }
            },
            viajes: limpios,
            detallados: f.detallado ? [...ctx.values()].filter(c => c.parte > 0).map(c => this.armarDetalladoLote(c, modo)) : undefined
        };
    }

    async reporteViaje(id: number, f: FiltrosReporte = {}): Promise<any> {
        const r = await this.reporteViajes({ ...f, ids: [id], desde: undefined, hasta: undefined, detallado: true });
        const v = r.viajes[0];
        return { ...v, detallados: r.detallados, filtros: r.filtros };
    }

    async detalladoLote(idLote: number): Promise<any> {
        const ctx = await this.cargarContexto([idLote]);
        const c = ctx.get(idLote);
        if (!c) throw AppError.noEncontrado('Lote no encontrado');
        return this.armarDetalladoLote(c, 'proporcional');
    }

    async detalladoMinero(idMinero: number, desde?: string, hasta?: string): Promise<any> {
        const filas = await this.repo.obtenerEntradasDeMinero(idMinero, desde, hasta);
        if (!filas.length) return { id_minero: idMinero, desde: desde ?? null, hasta: hasta ?? null, minero: null, volquetas: [], totales: {} };
        const volquetas = filas.map(a => {
            const peso = n(a.peso_llegada_planta);
            const tonHum = peso * hum(a.porcentaje_humedad), tonSeca = peso - tonHum;
            const gramos = tonSeca * n(a.tenor);
            const precioTotal = n(a.precio_total) || gramos * n(a.precio_por_gramo);
            const exced = n(a.excedente_calculado), flete = n(a.costo_volqueta), cargue = n(a.costo_cargue), pesada = n(a.costo_bascula);
            return {
                numero_volqueta: a.numero_volqueta, fecha: a.fecha_llegada, mina: a.mina, lotes: a.lotes ?? null,
                peso: r4(peso), humedad: hum(a.porcentaje_humedad), ton_humedad: r4(tonHum), ton_seca: r4(tonSeca),
                tenor: n(a.tenor), gramos: r4(gramos), precio_por_gramo: n(a.precio_por_gramo),
                precio_total: r2(precioTotal), excedente: r2(exced), flete: r2(flete), cargue: r2(cargue), pesada: r2(pesada),
                total_material: r2(precioTotal + exced + flete + cargue + pesada)
            };
        });
        const tot = (k: string) => volquetas.reduce((s, v: any) => s + n(v[k]), 0);
        return {
            id_minero: idMinero, minero: filas[0].minero, desde: desde ?? null, hasta: hasta ?? null,
            volquetas,
            totales: { peso: r4(tot('peso')), ton_seca: r4(tot('ton_seca')), gramos: r4(tot('gramos')),
                precio_total: r2(tot('precio_total')), excedente: r2(tot('excedente')), flete: r2(tot('flete')),
                cargue: r2(tot('cargue')), pesada: r2(tot('pesada')), total_material: r2(tot('total_material')) }
        };
    }
}
