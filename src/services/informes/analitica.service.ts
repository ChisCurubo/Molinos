import { IAnaliticaRepository } from '../../ports/informes/repository_port/analitica.repository.interface';
import { IAnaliticaService } from '../../ports/informes/service_port/analitica.service.interface';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { Alerta } from '../../ports/informes/service_port/informes.service.interface';
import { IReporteService } from '../../ports/material/reporte.interface';
import { n, nn, redondear, dividir, pct, mesesDelRango, serieMensual } from './informes.service';

// ---- Umbrales (documentados en docs/frontend/PROMPT_FRONTEND_DASHBOARDS_AVANZADOS.md) ----
const CV_ESTABLE = 0.25, CV_MODERADA = 0.5;     // coeficiente de variación del tenor (desv / promedio)
const MIN_ENTRADAS_CONSISTENCIA = 5;            // con menos entradas con tenor no se clasifica
const MERMA_OK = 2, MERMA_REVISAR = 5;          // % de merma de Au en un viaje (en valor absoluto)
const DIAS_LOTE_ABIERTO = 30;                   // un lote en proceso más de estos días se marca como alerta

const ymd = (d: any): string | null => {
    if (!d) return null;
    if (typeof d === 'string') return d.slice(0, 10);
    const x = new Date(d);
    return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};
const diasEntre = (a: any, b: any): number | null => {
    if (!a || !b) return null;
    const da = new Date(`${ymd(a)}T00:00:00`), db = new Date(`${ymd(b)}T00:00:00`);
    return Math.round((db.getTime() - da.getTime()) / 86400000);
};
const promedio = (xs: number[]): number | null => (xs.length ? redondear(xs.reduce((s, x) => s + x, 0) / xs.length, 1) : null);
const valido = (v: any): v is number => v !== null && v !== undefined && Number.isFinite(Number(v)) && Number(v) >= 0;

export class AnaliticaService implements IAnaliticaService {
    constructor(private repo: IAnaliticaRepository, private reporte: IReporteService) {}

    // ======================= 1. TRAZABILIDAD DE UN LOTE =======================
    // Reutiliza el DETALLADO del lote (que ya calcula reparto, saldo y merma) y le suma las etapas y los tiempos.
    async trazabilidadLote(idLote: number): Promise<any> {
        const [det, viajes, t] = await Promise.all([this.reporte.detalladoLote(idLote), this.repo.viajesDeLote(idLote), this.repo.tiemposLote(idLote)]);

        const estadoViaje = new Map<number, string>(viajes.map(v => [Number(v.id_viaje), v.estado]));
        const vendidoPor = (estado: string) => det.reparto
            .filter((l: any) => !l.es_remanente && estadoViaje.get(Number(l.id_viaje)) === estado)
            .reduce((s: number, l: any) => s + n(l.vendido_t), 0);
        const aportado = det.volquetas.reduce((s: number, v: any) => s + n(v.ton_seca) * n(v.fraccion_en_lote), 0);
        const concentrado = n(det.lote.ton_secas);
        const despachado = vendidoPor('despachado'), armado = vendidoPor('almacenado');
        const queda = n(det.saldo.ton_secas);
        const m = det.merma;

        const tiempos = {
            primera_llegada: ymd(t.primera_llegada), ultima_llegada: ymd(t.ultima_llegada),
            inicio_lote: ymd(t.fecha_inicio), fin_lote: ymd(t.fecha_fin), primer_viaje: ymd(t.primer_viaje),
            dias_acopio: diasEntre(t.primera_llegada, t.fecha_inicio),
            dias_proceso: diasEntre(t.fecha_inicio, t.fecha_fin),
            dias_a_viaje: diasEntre(t.fecha_fin, t.primer_viaje),
            dias_total: diasEntre(t.primera_llegada, t.primer_viaje)
        };

        const advertencias: string[] = [];
        if (!det.volquetas.length) advertencias.push('El lote no tiene material de origen vinculado');
        if (aportado > n(det.totales_volquetas.ton_seca) + 0.001) {
            advertencias.push(`El lote aportó ${redondear(aportado, 2)} t secas, pero las volquetas vinculadas suman solo ${redondear(n(det.totales_volquetas.ton_seca), 2)} t secas: revisa las toneladas aportadas de sus entradas`);
        }
        if (!det.analisis) advertencias.push('El lote no tiene análisis de concentrado: no se pueden calcular gramos vendidos');
        for (const [k, v] of Object.entries({ dias_acopio: tiempos.dias_acopio, dias_proceso: tiempos.dias_proceso, dias_a_viaje: tiempos.dias_a_viaje })) {
            if (v !== null && v < 0) advertencias.push(`Fechas inconsistentes (${k} negativo): revisa las fechas del lote, de las entradas o del viaje`);
        }
        if (Math.abs(n(m.pct_merma_au)) > MERMA_REVISAR) advertencias.push(`Merma de Au de ${redondear(n(m.pct_merma_au), 1)} %: fuera de lo esperado`);

        return {
            lote: det.lote,
            analisis: det.analisis,
            etapas: {
                recibido: { volquetas: det.volquetas.length, ton_humedas: redondear(n(det.totales_volquetas.peso), 4), ton_secas: redondear(n(det.totales_volquetas.ton_seca), 4), gramos_au: redondear(n(det.totales_volquetas.gramos), 2) },
                aportado_al_lote_ton_secas: redondear(aportado, 4),
                concentrado_producido_ton_secas: redondear(concentrado, 4),
                relacion_concentracion: dividir(aportado, concentrado),
                vendido: {
                    despachado_ton_secas: redondear(despachado, 4), en_viaje_armado_ton_secas: redondear(armado, 4),
                    total_ton_secas: redondear(despachado + armado, 4)
                },
                queda_en_canoa_ton_secas: redondear(queda, 4),
                diferencia_ton_secas: redondear(concentrado - despachado - armado - queda, 4)
            },
            oro: {
                comprado_g: m.gramos_au_comprados, vendido_g: m.gramos_au_vendidos, queda_g: m.gramos_au_quedan,
                merma_g: m.merma_au, pct_merma: m.pct_merma_au, merma_manual_registrada_g: m.merma_au_manual_registrada
            },
            costos: {
                material: det.totales_volquetas.precio_total, excedente: det.totales_volquetas.excedente, flete: det.totales_volquetas.flete,
                cargue: det.totales_volquetas.cargue, pesada: det.totales_volquetas.pesada, maquila_lote: det.parametros_reparto.maquila_lote,
                costo_material_lote: det.parametros_reparto.costo_material_lote
            },
            tiempos,
            volquetas: det.volquetas,
            viajes: viajes.map(v => ({ id_viaje: v.id_viaje, numero_viaje: v.numero_viaje, fecha: ymd(v.fecha), estado: v.estado, es_remanente: !!v.es_remanente, concentrado_seco: nn(v.concentrado_seco) })),
            reparto: det.reparto,
            advertencias
        };
    }

    // ======================= 2. CUMPLIMIENTO DE VIAJES =======================
    async dashboardViajes(r: RangoFechas): Promise<any> {
        const rep = await this.reporte.reporteViajes({ desde: r.desde, hasta: r.hasta });
        const semaforo = (comprados: number, vendidos: number, pctMerma: number) =>
            comprados <= 0 || vendidos <= 0 ? 'sin_datos' : Math.abs(pctMerma) <= MERMA_OK ? 'ok' : Math.abs(pctMerma) <= MERMA_REVISAR ? 'revisar' : 'critico';

        const porViaje = rep.viajes.map((v: any) => {
            const c = v.inf.conciliacion, tot = v.costeo.totales, sgs = v.inf.planta_vs_sgs;
            const filas = v.costeo.filas as any[];
            const tCompra = dividir(filas.reduce((s, f) => s + n(f.au_promedio_compra) * n(f.concentrado_t), 0), filas.reduce((s, f) => s + n(f.concentrado_t), 0), 4);
            return {
                id: v.viaje.id, numero_viaje: v.viaje.numero_viaje, fecha: ymd(v.viaje.fecha), estado: v.viaje.estado,
                ton_secas: n(v.inf.totales.ton_secas),
                gramos_au_comprados: n(c.gramos_au_comprados), gramos_au_vendidos: n(c.gramos_au_vendidos),
                merma_au_g: n(c.merma_au), pct_merma_au: n(c.pct_merma_au), pct_recuperacion_au: n(c.pct_recuperacion_au),
                semaforo: semaforo(n(c.gramos_au_comprados), n(c.gramos_au_vendidos), n(c.pct_merma_au)),
                tenor_compra: tCompra, tenor_venta: nn(v.inf.promedio_ponderado.au_gr_t),
                costo_total: n(tot.total_viaje), excedente: n(tot.excedente), maquila: n(tot.maquila),
                costo_por_gramo_vendido: dividir(n(tot.total_viaje), n(c.gramos_au_vendidos)),
                con_sgs: !!sgs.sgs,
                dif_peso_pct_vs_sgs: sgs.diferencia ? nn(sgs.diferencia.peso.pct) : null,
                dif_au_pct_vs_sgs: sgs.diferencia ? nn(sgs.diferencia.au.pct) : null,
                advertencias: v.advertencias.length
            };
        });

        const cons = rep.consolidado;
        const conSgs = porViaje.filter((v: any) => v.con_sgs).length;
        const meses = mesesDelRango(r);
        const porMes = new Map<string, any[]>();
        for (const v of porViaje) { const k = (v.fecha ?? '').slice(0, 7); (porMes.get(k) ?? porMes.set(k, []).get(k)!).push(v); }
        const sum = (xs: any[], k: string) => xs.reduce((s, x) => s + n(x[k]), 0);

        const alertas: Alerta[] = [];
        const sinAnalisis = rep.viajes.filter((v: any) => v.advertencias.some((a: string) => a.includes('no tiene análisis'))).length;
        const criticos = porViaje.filter((v: any) => v.semaforo === 'critico').length;
        if (sinAnalisis) alertas.push({ nivel: 'aviso', codigo: 'VIAJES_SIN_ANALISIS_CONCENTRADO', cantidad: sinAnalisis, mensaje: `${sinAnalisis} viaje(s) tienen lotes sin análisis de concentrado: sus gramos vendidos salen en 0` });
        if (criticos) alertas.push({ nivel: 'critico', codigo: 'VIAJES_MERMA_ALTA', cantidad: criticos, mensaje: `${criticos} viaje(s) con merma de Au mayor a ${MERMA_REVISAR} %` });
        if (porViaje.length && !conSgs) alertas.push({ nivel: 'info', codigo: 'SIN_PESO_FINAL_SGS', cantidad: porViaje.length, mensaje: 'Ningún viaje del rango tiene peso final / SGS cargado: no se puede comparar planta vs SGS' });

        return {
            rango: r, generado_en: new Date().toISOString(), maquila: 'proporcional',
            kpis: {
                viajes: porViaje.length, viajes_despachados: porViaje.filter((v: any) => v.estado === 'despachado').length,
                ton_concentrado_secas: n(cons.inf.totales.ton_secas),
                gramos_au_comprados: n(cons.inf.conciliacion.gramos_au_comprados), gramos_au_vendidos: n(cons.inf.conciliacion.gramos_au_vendidos),
                pct_merma_au: n(cons.inf.conciliacion.pct_merma_au), pct_recuperacion_au: n(cons.inf.conciliacion.pct_recuperacion_au),
                costo_total: n(cons.costeo.total), excedente: n(cons.costeo.excedente), maquila: n(cons.costeo.maquila),
                costo_por_gramo_vendido: dividir(n(cons.costeo.total), n(cons.inf.conciliacion.gramos_au_vendidos)),
                viajes_con_sgs: conSgs
            },
            series: {
                por_mes: meses.map(mes => {
                    const vs = porMes.get(mes) ?? [];
                    const comp = sum(vs, 'gramos_au_comprados'), vend = sum(vs, 'gramos_au_vendidos');
                    return { mes, viajes: vs.length, gramos_au_comprados: redondear(comp, 2), gramos_au_vendidos: redondear(vend, 2),
                        pct_recuperacion_au: pct(vend, comp), costo_total: sum(vs, 'costo_total') };
                })
            },
            semaforo_resumen: ['ok', 'revisar', 'critico', 'sin_datos'].map(s => ({ semaforo: s, viajes: porViaje.filter((v: any) => v.semaforo === s).length })),
            viajes: porViaje,
            alertas
        };
    }

    // ======================= 3. CALIDAD POR MINA Y MINERO =======================
    private consistencia(desv: number | null, prom: number | null, conTenor: number): { cv: number | null; consistencia: string } {
        if (conTenor < MIN_ENTRADAS_CONSISTENCIA || desv === null || !prom) return { cv: null, consistencia: 'pocos_datos' };
        const cv = desv / prom;
        return { cv: redondear(cv, 3), consistencia: cv < CV_ESTABLE ? 'estable' : cv < CV_MODERADA ? 'moderada' : 'volatil' };
    }
    private filaCalidad(f: any) {
        const prom = nn(f.tenor_promedio), desv = nn(f.tenor_desv);
        return {
            ...(f.id_mina !== undefined ? { id_mina: f.id_mina, mina: f.mina, minero: f.minero } : { id_minero: f.id_minero, minero: f.minero, minas: n(f.minas) }),
            entradas: n(f.entradas), entradas_con_tenor: n(f.con_tenor), ton_secas: redondear(n(f.ton_secas), 4),
            tenor_ponderado: redondear(nn(f.tenor_ponderado), 4), tenor_min: nn(f.tenor_min), tenor_max: nn(f.tenor_max), tenor_desv: redondear(desv, 4),
            humedad_promedio: redondear(nn(f.humedad_promedio), 4),
            ...this.consistencia(desv, prom, n(f.con_tenor))
        };
    }

    async dashboardCalidad(r: RangoFechas): Promise<any> {
        const [k, minas, mineros, humedad] = await Promise.all([
            this.repo.calidadKpis(r), this.repo.calidadPorMina(r, 20), this.repo.calidadPorMinero(r, 10), this.repo.distribucionHumedad(r)
        ]);
        const top = minas.filter(m => n(m.con_tenor) > 0).slice(0, 5);
        const mensual = await this.repo.tenorMensualPorMina(r, top.map(m => Number(m.id_mina)));
        const meses = mesesDelRango(r);
        const minasMapeadas = minas.map(m => this.filaCalidad(m));
        const volatiles = minasMapeadas.filter(m => m.consistencia === 'volatil').length;

        const alertas: Alerta[] = [];
        const sinTenor = n(k.entradas) - n(k.con_tenor);
        if (sinTenor > 0) alertas.push({ nivel: 'aviso', codigo: 'ENTRADAS_SIN_TENOR', cantidad: sinTenor, mensaje: `${sinTenor} entrada(s) del rango no tienen tenor y no entran en este análisis de calidad` });
        if (volatiles > 0) alertas.push({ nivel: 'info', codigo: 'MINAS_VOLATILES', cantidad: volatiles, mensaje: `${volatiles} mina(s) con tenor muy variable (coeficiente de variación ≥ ${CV_MODERADA})` });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                entradas: n(k.entradas), entradas_con_tenor: n(k.con_tenor), tenor_ponderado: redondear(nn(k.tenor_ponderado), 4),
                tenor_desv: redondear(nn(k.tenor_desv), 4), tenor_min: nn(k.tenor_min), tenor_max: nn(k.tenor_max),
                humedad_promedio: redondear(nn(k.humedad_promedio), 4), humedad_max: redondear(nn(k.humedad_max), 4),
                minas_volatiles: volatiles
            },
            por_mina: minasMapeadas,
            por_minero: mineros.map(m => this.filaCalidad(m)),
            tendencia_tenor: {
                meses,
                series: top.map(m => ({
                    id_mina: m.id_mina, mina: m.mina,
                    tenor_ponderado: meses.map(mes => redondear(nn(mensual.find(x => x.mes === mes && Number(x.id_mina) === Number(m.id_mina))?.tenor_ponderado), 4))
                }))
            },
            distribucion_humedad: humedad.map(h => ({ rango: h.rango, entradas: n(h.entradas), ton_secas: redondear(n(h.ton_secas), 4) })),
            alertas
        };
    }

    // ======================= 4. RENTABILIDAD POR MINA =======================
    // Costo directo = material + flete + cargue + báscula + maquila + adicional. El excedente es el beneficio de la empresa (no un costo).
    private derivar(f: any) {
        const gramos = n(f.gramos_au), ton = n(f.ton_secas);
        const costo = n(f.material) + n(f.flete) + n(f.cargue) + n(f.bascula) + n(f.maquila) + n(f.adicional);
        return {
            ton_secas: redondear(ton, 4), gramos_au: redondear(gramos, 2),
            material: n(f.material), flete: n(f.flete), cargue: n(f.cargue), bascula: n(f.bascula), maquila: n(f.maquila), adicional: n(f.adicional),
            costo_directo: redondear(costo, 2), excedente: n(f.excedente),
            costo_por_gramo: dividir(costo, gramos), costo_por_ton_seca: dividir(costo, ton),
            excedente_por_ton_seca: dividir(n(f.excedente), ton), excedente_pct_costo: pct(n(f.excedente), costo),
            flete_por_ton_seca: dividir(n(f.flete), ton)
        };
    }

    async dashboardRentabilidad(r: RangoFechas): Promise<any> {
        const [k, mes, minas] = await Promise.all([this.repo.rentabilidadKpis(r), this.repo.rentabilidadPorMes(r), this.repo.rentabilidadPorMina(r, 15)]);
        const meses = mesesDelRango(r);
        const kd = this.derivar(k);
        const sinGramos = n(k.entradas) > 0 && n(k.gramos_au) === 0;
        const alertas: Alerta[] = [];
        if (n(k.sin_valorar) > 0) alertas.push({ nivel: 'info', codigo: 'ENTRADAS_SIN_VALORAR_EXCLUIDAS', cantidad: n(k.sin_valorar), mensaje: `${n(k.sin_valorar)} entrada(s) del rango aún no están valoradas (sin tenor ni humedad): no entran en estos costos por unidad` });
        if (sinGramos) alertas.push({ nivel: 'aviso', codigo: 'SIN_GRAMOS', cantidad: n(k.entradas), mensaje: 'Las entradas del rango no tienen gramos de Au calculados: no se puede calcular el costo por gramo' });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: { entradas: n(k.entradas), entradas_sin_valorar_excluidas: n(k.sin_valorar), ...kd },
            desglose_costos: [
                { concepto: 'Material (pagado al minero)', valor: kd.material }, { concepto: 'Flete', valor: kd.flete },
                { concepto: 'Cargue', valor: kd.cargue }, { concepto: 'Báscula', valor: kd.bascula },
                { concepto: 'Maquila', valor: kd.maquila }, { concepto: 'Adicional', valor: kd.adicional }
            ],
            series: { por_mes: serieMensual(meses, mes, f => this.derivar(f ?? {})) },
            por_mina: minas.map(m => ({ id_mina: m.id_mina, mina: m.mina, minero: m.minero, entradas: n(m.entradas), ...this.derivar(m) })),
            alertas
        };
    }

    // ======================= 6. TIEMPO DE CICLO =======================
    async dashboardCiclo(r: RangoFechas): Promise<any> {
        const lotes = await this.repo.cicloLotes(r);
        const vals = (k: string, xs = lotes) => xs.map(l => nn(l[k])).filter(valido).map(Number);
        const inconsistentes = lotes.filter(l => ['dias_acopio', 'dias_proceso', 'dias_a_viaje'].some(k => nn(l[k]) !== null && Number(l[k]) < 0)).length;
        const acopio = promedio(vals('dias_acopio')), proceso = promedio(vals('dias_proceso')), aViaje = promedio(vals('dias_a_viaje'));
        const meses = mesesDelRango(r);
        const porMes = new Map<string, any[]>();
        for (const l of lotes) (porMes.get(l.mes) ?? porMes.set(l.mes, []).get(l.mes)!).push(l);

        const total = (l: any) => ['dias_acopio', 'dias_proceso', 'dias_a_viaje'].reduce((s, k) => s + (valido(nn(l[k])) ? Number(l[k]) : 0), 0);
        const lentos = [...lotes].sort((a, b) => total(b) - total(a)).slice(0, 10).map(l => ({
            id: l.id, codigo: l.codigo, estado: l.estado, fecha_inicio: ymd(l.fecha_inicio), fecha_fin: ymd(l.fecha_fin),
            dias_acopio: redondear(nn(l.dias_acopio), 1), dias_proceso: nn(l.dias_proceso), dias_a_viaje: nn(l.dias_a_viaje), dias_total: redondear(total(l), 1)
        }));
        const abiertos = lotes.filter(l => l.estado === 'en_proceso' && nn(l.dias_abierto) !== null)
            .sort((a, b) => Number(b.dias_abierto) - Number(a.dias_abierto)).slice(0, 10)
            .map(l => ({ id: l.id, codigo: l.codigo, fecha_inicio: ymd(l.fecha_inicio), dias_abierto: Number(l.dias_abierto) }));
        const buckets = [['≤ 15 días', 0, 15], ['16 a 30 días', 16, 30], ['31 a 45 días', 31, 45], ['46 a 60 días', 46, 60], ['Más de 60 días', 61, Infinity]] as const;
        const durProceso = vals('dias_proceso');

        const alertas: Alerta[] = [];
        const viejos = abiertos.filter(a => a.dias_abierto > DIAS_LOTE_ABIERTO).length;
        if (viejos) alertas.push({ nivel: 'aviso', codigo: 'LOTES_ABIERTOS_LARGO', cantidad: viejos, mensaje: `${viejos} lote(s) siguen en proceso hace más de ${DIAS_LOTE_ABIERTO} días` });
        if (inconsistentes) alertas.push({ nivel: 'aviso', codigo: 'FECHAS_INCONSISTENTES', cantidad: inconsistentes, mensaje: `${inconsistentes} lote(s) tienen fechas inconsistentes (días negativos): se excluyen de los promedios` });
        const sinViaje = lotes.filter(l => l.estado !== 'en_proceso' && nn(l.dias_a_viaje) === null).length;
        if (sinViaje) alertas.push({ nivel: 'info', codigo: 'LOTES_SIN_VIAJE', cantidad: sinViaje, mensaje: `${sinViaje} lote(s) ya cerrados aún no tienen ningún viaje` });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                lotes: lotes.length, lotes_abiertos: lotes.filter(l => l.estado === 'en_proceso').length,
                dias_acopio_promedio: acopio, dias_proceso_promedio: proceso, dias_a_viaje_promedio: aViaje,
                dias_total_promedio: redondear((acopio ?? 0) + (proceso ?? 0) + (aViaje ?? 0), 1),
                dias_proceso_max: durProceso.length ? Math.max(...durProceso) : null, fechas_inconsistentes: inconsistentes
            },
            series: {
                por_mes: meses.map(mes => {
                    const ls = porMes.get(mes) ?? [];
                    return { mes, lotes: ls.length, dias_acopio: promedio(vals('dias_acopio', ls)), dias_proceso: promedio(vals('dias_proceso', ls)), dias_a_viaje: promedio(vals('dias_a_viaje', ls)) };
                })
            },
            distribucion_duracion_proceso: buckets.map(([rango, a, b]) => ({ rango, lotes: durProceso.filter(d => d >= a && d <= b).length })),
            lotes_mas_lentos: lentos,
            lotes_abiertos_mas_viejos: abiertos,
            alertas
        };
    }

    // ======================= 7. LABORATORIO =======================
    async dashboardLaboratorio(r: RangoFechas): Promise<any> {
        const [ce, cl, sl, bk, bm, bmina, btop, rean, demora] = await Promise.all([
            this.repo.coberturaEntradas(r), this.repo.coberturaLotes(r), this.repo.analisisSinLaboratorio(r),
            this.repo.brechaKpis(r), this.repo.brechaPorMes(r), this.repo.brechaPorMina(r, 10), this.repo.brechaTopEntradas(r, 10),
            this.repo.reanalisis(r), this.repo.demoraLaboratorio(r)
        ]);
        const meses = mesesDelRango(r);
        const pagado = nn(bk.tenor_pagado), analizado = nn(bk.tenor_analizado);
        const sinCabeza = n(ce.entradas) - n(ce.con_cabeza);
        const lotesSin = n(cl.lotes) - n(cl.con_analisis);

        const alertas: Alerta[] = [];
        if (n(sl.sin_laboratorio) > 0) alertas.push({ nivel: 'aviso', codigo: 'ANALISIS_SIN_LABORATORIO', cantidad: n(sl.sin_laboratorio), mensaje: `${n(sl.sin_laboratorio)} de ${n(sl.analisis)} análisis no tienen laboratorio asignado` });
        if (sinCabeza > 0) alertas.push({ nivel: 'aviso', codigo: 'ENTRADAS_SIN_ANALISIS_CABEZA', cantidad: sinCabeza, mensaje: `${sinCabeza} entrada(s) del rango no tienen análisis de cabeza (${redondear(n(ce.ton_sin_cabeza), 1)} t secas)` });
        if (lotesSin > 0) alertas.push({ nivel: 'aviso', codigo: 'LOTES_SIN_ANALISIS_CONCENTRADO', cantidad: lotesSin, mensaje: `${lotesSin} lote(s) cerrados no tienen análisis de concentrado` });
        if (n(bk.atipicos) > 0) alertas.push({ nivel: 'aviso', codigo: 'ANALISIS_ATIPICOS', cantidad: n(bk.atipicos), mensaje: `${n(bk.atipicos)} análisis de cabeza superan 100 g/t (probable error de captura): distorsionan la brecha; revisa la lista de mayores brechas` });
        if (n(bk.pagado_mayor) > 0) alertas.push({ nivel: 'info', codigo: 'PAGADO_MAYOR_QUE_ANALIZADO', cantidad: n(bk.pagado_mayor), mensaje: `${n(bk.pagado_mayor)} entrada(s) se tasaron con más ley de la que dio el análisis de cabeza` });

        return {
            rango: r, generado_en: new Date().toISOString(),
            kpis: {
                analisis: n(sl.analisis), analisis_sin_laboratorio: n(sl.sin_laboratorio), analisis_sin_numero: n(sl.sin_numero),
                entradas: n(ce.entradas), entradas_con_cabeza: n(ce.con_cabeza), entradas_sin_cabeza: sinCabeza, pct_cobertura_cabeza: pct(n(ce.con_cabeza), n(ce.entradas)),
                ton_sin_cabeza: redondear(n(ce.ton_sin_cabeza), 4),
                lotes_cerrados: n(cl.lotes), lotes_con_concentrado: n(cl.con_analisis), lotes_sin_concentrado: lotesSin, pct_cobertura_concentrado: pct(n(cl.con_analisis), n(cl.lotes)),
                entradas_reanalizadas: n(rean.entradas), dispersion_reanalisis_promedio: redondear(nn(rean.dispersion_promedio), 4),
                dias_respuesta_promedio: redondear(nn(demora.dias_promedio), 1), dias_respuesta_max: nn(demora.dias_max)
            },
            // brecha = analizado − pagado. Positiva: se tasó con MENOS ley que la del análisis de cabeza.
            brecha_tenor: {
                entradas_comparadas: n(bk.entradas), ton_secas: redondear(n(bk.ton_secas), 4),
                // Sin los análisis atípicos (> 100 g/t, casi seguro errores de captura): es la lectura confiable de la brecha.
                sin_atipicos: {
                    umbral_atipico_gr_t: 100, entradas_atipicas: n(bk.atipicos), entradas: n(bk.n_normal), ton_secas: redondear(n(bk.ton_normal), 4),
                    tenor_pagado: redondear(nn(bk.tenor_pagado_normal), 4), tenor_analizado: redondear(nn(bk.tenor_analizado_normal), 4),
                    brecha_gr_t: nn(bk.tenor_pagado_normal) !== null && nn(bk.tenor_analizado_normal) !== null ? redondear(Number(bk.tenor_analizado_normal) - Number(bk.tenor_pagado_normal), 4) : null,
                    brecha_pct: nn(bk.tenor_analizado_normal) ? redondear(((Number(bk.tenor_analizado_normal) - Number(bk.tenor_pagado_normal)) / Number(bk.tenor_analizado_normal)) * 100, 1) : null,
                    gramos_diferencia: redondear(n(bk.gramos_diferencia_normal), 2)
                },
                tenor_pagado: redondear(pagado, 4), tenor_analizado: redondear(analizado, 4),
                brecha_gr_t: pagado !== null && analizado !== null ? redondear(analizado - pagado, 4) : null,
                brecha_pct: pagado !== null && analizado ? redondear(((analizado - pagado) / analizado) * 100, 1) : null,
                gramos_diferencia: redondear(n(bk.gramos_diferencia), 2),
                entradas_pagadas_con_menos: n(bk.pagado_menor), entradas_pagadas_con_mas: n(bk.pagado_mayor),
                entradas_iguales: n(bk.entradas) - n(bk.pagado_menor) - n(bk.pagado_mayor)
            },
            series: {
                brecha_por_mes: serieMensual(meses, bm, f => ({
                    entradas: n(f?.entradas), tenor_pagado: redondear(nn(f?.tenor_pagado), 4), tenor_analizado: redondear(nn(f?.tenor_analizado), 4),
                    gramos_diferencia: redondear(n(f?.gramos_diferencia), 2)
                }))
            },
            brecha_por_mina: bmina.map(m => ({ id_mina: m.id_mina, mina: m.mina, entradas: n(m.entradas), ton_secas: redondear(n(m.ton_secas), 4),
                tenor_pagado: redondear(nn(m.tenor_pagado), 4), tenor_analizado: redondear(nn(m.tenor_analizado), 4), gramos_diferencia: redondear(n(m.gramos_diferencia), 2) })),
            mayores_brechas: btop.map(e => ({ id_entrada: e.id_entrada, numero_volqueta: e.numero_volqueta, fecha: ymd(e.fecha_llegada), mina: e.mina,
                numero_analisis: e.numero_analisis, tenor_pagado: nn(e.tenor_pagado), tenor_analizado: nn(e.tenor_analizado), brecha: redondear(nn(e.brecha), 4),
                ton_secas: redondear(n(e.ton_secas), 4), gramos_diferencia: redondear(n(e.gramos_diferencia), 2) })),
            alertas
        };
    }
}
