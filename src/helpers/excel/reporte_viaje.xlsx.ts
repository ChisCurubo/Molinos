import ExcelJS from 'exceljs';
import { COP, FECHA, PCT, T2, T3, dia, estiloTotal, fechaExcel, fx, n, nombreHoja, relleno } from './comun';

// Libro "REPORTE VIAJE". Portado de claude-dessing/src/utils/reporteViajeExcel.ts (mismas hojas, columnas,
// colores y formatos) con el formato de PLANTILLA REPORTE VIAJE.xlsx para el DETALLADO.
//
// FÓRMULAS (decisión):
//  · DETALLADO: vivo. Ton humedad/seca, gramos, precio total, total por volqueta, totales, costo y maquila por
//    tonelada, reparto entre viajes, gramos vendidos y merma son fórmulas. Lo que se digita va en amarillo.
//  · INF y COSTEO: las filas por lote van FIJAS (son el resultado del servicio, que depende del modo de maquila,
//    del filtro por minero y de todos los viajes del lote, y eso no se puede reproducir con celdas de una hoja);
//    los totales, el promedio ponderado, el total por fila y las diferencias van como fórmula.

const AZUL = '1F3864';
const VERDE = 'E2EFDA';
const AMARILLO = 'FFF2CC';
const MIN_FILAS = 6;

type Hoja = ExcelJS.Worksheet;

function cabecera(ws: Hoja, fila: number, titulos: string[], color = AZUL, alto = 42): void {
    const h = ws.getRow(fila);
    titulos.forEach((t, i) => {
        const c = h.getCell(i + 1);
        c.value = t;
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = relleno(color);
        c.alignment = { wrapText: true, vertical: 'middle', horizontal: 'center' };
    });
    h.height = alto;
}

function titulo(ws: Hoja, texto: string): void {
    ws.getCell('A1').value = texto;
    ws.getCell('A1').font = { bold: true, size: 13 };
}

const seccion = (ws: Hoja, r: number, texto: string): void => {
    ws.getCell(r, 1).value = texto;
    ws.getCell(r, 1).font = { bold: true };
};

// ---------------------------------------------------------------------------------------------- INF
function hojaInf(wb: ExcelJS.Workbook, vj: any | null): void {
    const num = vj?.viaje?.numero_viaje ?? '____';
    const fecha = vj ? dia(vj.viaje.fecha) : '__/__/____';
    const ws = wb.addWorksheet(nombreHoja(wb, `INF ${num}`));
    titulo(ws, `INFORME DE CARGA — VIAJE ${num}   SALIÓ ${fecha}`);
    cabecera(ws, 3, ['MATERIAL (LOTE)', 'N° ANÁLISIS', 'AU (g/t)', 'AG (g/t)', 'TON HÚMEDAS', 'HUMEDAD %', 'TON SECAS', 'AU GRAMOS', 'AG GRAMOS', 'LABORATORIO']);
    const lotes: any[] = vj?.inf?.lotes ?? [];
    const total = Math.max(lotes.length, MIN_FILAS);
    for (let k = 0; k < total; k++) {
        const r = 4 + k, l = lotes[k];
        const row = ws.getRow(r);
        if (l) {
            row.values = [l.codigo_lote, l.numero_analisis, n(l.au_gr_t), n(l.ag_gr_t), n(l.ton_humedas), n(l.humedad), n(l.ton_secas), n(l.gramos_au), n(l.gramos_ag), l.laboratorio ?? ''];
        }
        [3, 4, 8, 9].forEach((c) => { row.getCell(c).numFmt = T2; });
        [5, 7].forEach((c) => { row.getCell(c).numFmt = T3; });
        row.getCell(6).numFmt = PCT;
    }
    const rt = 4 + total, a = 4, z = rt - 1;
    const T = vj?.inf?.totales ?? { ton_humedas: 0, ton_secas: 0, gramos_au: 0, gramos_ag: 0 };
    const P = vj?.inf?.promedio_ponderado ?? { au_gr_t: 0, ag_gr_t: 0 };
    const tot = ws.getRow(rt);
    tot.getCell(1).value = 'TOTAL';
    tot.getCell(3).value = fx(`IFERROR(H${rt}/G${rt},"")`, n(P.au_gr_t));
    tot.getCell(4).value = fx(`IFERROR(I${rt}/G${rt},"")`, n(P.ag_gr_t));
    tot.getCell(5).value = fx(`SUM(E${a}:E${z})`, n(T.ton_humedas));
    tot.getCell(7).value = fx(`SUM(G${a}:G${z})`, n(T.ton_secas));
    tot.getCell(8).value = fx(`SUM(H${a}:H${z})`, n(T.gramos_au));
    tot.getCell(9).value = fx(`SUM(I${a}:I${z})`, n(T.gramos_ag));
    [3, 4, 8, 9].forEach((c) => { tot.getCell(c).numFmt = T2; });
    [5, 7].forEach((c) => { tot.getCell(c).numFmt = T3; });
    estiloTotal(tot, VERDE);

    // PLANTA vs SGS (peso final de Transfigura). Sin dato SGS queda la fila lista para digitar.
    let r = rt + 2;
    seccion(ws, r++, 'LABORATORIO: PLANTA vs SGS');
    const pl = vj?.inf?.planta_vs_sgs?.planta, sg = vj?.inf?.planta_vs_sgs?.sgs;
    const labs = (pl?.laboratorios ?? []).join(', ');
    cabecera(ws, r, ['', 'PESO SECO (t)', 'AU (g/t)', 'AG (g/t)'], AZUL, 20);
    const rPl = r + 1, rSg = r + 2, rDf = r + 3;
    ws.getCell(rPl, 1).value = labs ? `PLANTA (${labs})` : 'PLANTA (calculado arriba)';
    ws.getCell(rPl, 2).value = fx(`G${rt}`, n(T.ton_secas));
    ws.getCell(rPl, 3).value = fx(`C${rt}`, n(P.au_gr_t));
    ws.getCell(rPl, 4).value = fx(`D${rt}`, n(P.ag_gr_t));
    ws.getCell(rSg, 1).value = 'SGS';
    if (sg) { ws.getCell(rSg, 2).value = n(sg.peso_seco); ws.getCell(rSg, 3).value = n(sg.au); ws.getCell(rSg, 4).value = n(sg.ag); }
    [2, 3, 4].forEach((c) => { ws.getCell(rSg, c).fill = relleno(AMARILLO); });
    ws.getCell(rDf, 1).value = 'DIFERENCIA (PLANTA − SGS)';
    const dif = vj?.inf?.planta_vs_sgs?.diferencia;
    [['B', 2, dif?.peso?.valor], ['C', 3, dif?.au?.valor], ['D', 4, dif?.ag?.valor]].forEach(([L, c, v]: any) => {
        ws.getCell(rDf, c).value = fx(`IF(${L}${rSg}="","",${L}${rPl}-${L}${rSg})`, v === undefined || v === null ? '' : n(v));
    });
    [rPl, rSg, rDf].forEach((rr) => { ws.getCell(rr, 2).numFmt = T3; ws.getCell(rr, 3).numFmt = T2; ws.getCell(rr, 4).numFmt = T2; });
    r = rDf + 2;

    seccion(ws, r++, 'CONCILIACIÓN DE GRAMOS AU');
    const cn = vj?.inf?.conciliacion ?? {};
    const rC = r, rV = r + 1, rM = r + 2, rP = r + 3, rR = r + 4;
    ws.getCell(rC, 1).value = 'Gramos Au comprados (parte de este viaje)'; ws.getCell(rC, 2).value = n(cn.gramos_au_comprados);
    ws.getCell(rV, 1).value = 'Gramos Au que salieron'; ws.getCell(rV, 2).value = fx(`H${rt}`, n(cn.gramos_au_vendidos));
    ws.getCell(rM, 1).value = 'Merma Au (g)'; ws.getCell(rM, 2).value = fx(`B${rC}-B${rV}`, n(cn.merma_au));
    ws.getCell(rP, 1).value = '% merma'; ws.getCell(rP, 2).value = fx(`IFERROR(B${rM}/B${rC},0)`, n(cn.pct_merma_au) / 100);
    ws.getCell(rR, 1).value = '% recuperación (salieron / comprados)'; ws.getCell(rR, 2).value = fx(`IFERROR(B${rV}/B${rC},0)`, n(cn.pct_recuperacion_au) / 100);
    [rC, rV, rM].forEach((rr) => { ws.getCell(rr, 2).numFmt = T2; });
    [rP, rR].forEach((rr) => { ws.getCell(rr, 2).numFmt = PCT; });
    r = rR + 1;
    if (cn.saldo_lotes && n(cn.saldo_lotes.ton_secas) > 0) {
        ws.getCell(r, 1).value = 'Saldo que queda en planta (t secas / g Au)';
        ws.getCell(r, 2).value = n(cn.saldo_lotes.ton_secas); ws.getCell(r, 2).numFmt = T3;
        ws.getCell(r, 3).value = n(cn.saldo_lotes.gramos_au); ws.getCell(r, 3).numFmt = T2;
        r++;
    }

    const rem: any[] = vj?.remanentes ?? [];
    if (rem.length) {
        r++;
        seccion(ws, r++, 'REMANENTES (no suman en los totales)');
        cabecera(ws, r++, ['LOTE', 'TON SECAS', 'AU GRAMOS', 'AG GRAMOS'], AZUL, 20);
        for (const x of rem) {
            ws.getCell(r, 1).value = x.codigo_lote; ws.getCell(r, 2).value = n(x.ton_secas);
            ws.getCell(r, 3).value = n(x.gramos_au); ws.getCell(r, 4).value = n(x.gramos_ag);
            ws.getCell(r, 2).numFmt = T3; ws.getCell(r, 3).numFmt = T2; ws.getCell(r, 4).numFmt = T2;
            r++;
        }
    }
    const adv: string[] = vj?.advertencias ?? [];
    if (adv.length) {
        r++;
        seccion(ws, r++, 'ADVERTENCIAS');
        for (const a2 of adv) {
            const c = ws.getCell(r++, 1);
            c.value = a2;
            c.font = { color: { argb: 'FFC00000' } };
        }
    }
    ws.columns.forEach((c, i) => { c.width = i === 0 ? 38 : 16; });
}

// ------------------------------------------------------------------------------------------- COSTEO
function hojaCosteo(wb: ExcelJS.Workbook, vj: any | null): void {
    const num = vj?.viaje?.numero_viaje ?? '____';
    const c = vj?.costeo;
    const ws = wb.addWorksheet(nombreHoja(wb, `COSTEO ${num}`));
    titulo(ws, `COSTEO VIAJE A BARRANQUILLA ${num}   SALIÓ ${vj ? dia(vj.viaje.fecha) : '__/__/____'}   (maquila ${c?.modo_maquila ?? 'proporcional'})`);
    cabecera(ws, 3, ['LOTE', 'MATERIAL PRIMARIO (t)', 'CONCENTRADO SECO (t)', 'VALOR MATERIAL CON GASTOS', 'EXCEDENTE', 'AU PROM. COMPRA (g/t)', 'TENOR AU VENTA', 'GRS AU VENTA', 'MAQUILA', 'TOTAL']);
    const filas: any[] = c?.filas ?? [];
    const total = Math.max(filas.length, MIN_FILAS);
    for (let k = 0; k < total; k++) {
        const r = 4 + k, f = filas[k];
        const row = ws.getRow(r);
        if (f) {
            row.getCell(1).value = f.codigo_lote;
            row.getCell(2).value = n(f.material_primario_t); row.getCell(3).value = n(f.concentrado_t);
            row.getCell(4).value = n(f.valor_con_gastos); row.getCell(5).value = n(f.excedente);
            row.getCell(6).value = f.au_promedio_compra === null || f.au_promedio_compra === undefined ? null : n(f.au_promedio_compra);
            row.getCell(7).value = n(f.tenor_au_venta); row.getCell(8).value = n(f.gramos_au_venta);
            row.getCell(9).value = n(f.maquila);
        }
        row.getCell(10).value = fx(`D${r}+I${r}`, f ? n(f.total) : 0);
        [2, 3].forEach((x) => { row.getCell(x).numFmt = T3; });
        [4, 5, 9, 10].forEach((x) => { row.getCell(x).numFmt = COP; });
        [6, 7, 8].forEach((x) => { row.getCell(x).numFmt = T2; });
    }
    const rt = 4 + total, a = 4, z = rt - 1;
    const T = c?.totales ?? {};
    const tot = ws.getRow(rt);
    tot.getCell(1).value = 'TOTAL VIAJE';
    const sumas: [number, string, number, string][] = [
        [2, 'B', n(T.material_primario_t), T3], [3, 'C', n(T.concentrado_t), T3], [4, 'D', n(T.valor_con_gastos), COP],
        [5, 'E', n(T.excedente), COP], [8, 'H', n(T.gramos_au_venta), T2], [9, 'I', n(T.maquila), COP], [10, 'J', n(T.total_viaje), COP],
    ];
    for (const [col, L, v, fmt] of sumas) { tot.getCell(col).value = fx(`SUM(${L}${a}:${L}${z})`, v); tot.getCell(col).numFmt = fmt; }
    estiloTotal(tot, VERDE);
    ws.columns.forEach((col, i) => { col.width = i === 0 ? 26 : 16; });
}

// -------------------------------------------------------------------------------------- CONSOLIDADO
function hojaConsolidado(wb: ExcelJS.Workbook, r: any): void {
    const k = r.consolidado.costeo, g = r.consolidado.inf;
    const ws = wb.addWorksheet('CONSOLIDADO');
    titulo(ws, `CONSOLIDADO — ${r.total_viajes} VIAJES`);
    cabecera(ws, 3, ['VIAJE', 'FECHA', 'CONCENTRADO SECO (t)', 'VALOR MATERIAL CON GASTOS', 'MAQUILA', 'TOTAL VIAJE', 'GRS AU', 'GRS AG']);
    const viajes: any[] = r.viajes;
    viajes.forEach((v, i) => {
        const rr = 4 + i, t = v.costeo.totales, row = ws.getRow(rr);
        row.getCell(1).value = v.viaje.numero_viaje;
        row.getCell(2).value = fechaExcel(dia(v.viaje.fecha)); row.getCell(2).numFmt = FECHA;
        row.getCell(3).value = n(t.concentrado_t); row.getCell(4).value = n(t.valor_con_gastos); row.getCell(5).value = n(t.maquila);
        row.getCell(6).value = fx(`D${rr}+E${rr}`, n(t.total_viaje));
        row.getCell(7).value = n(t.gramos_au_venta); row.getCell(8).value = n(t.gramos_ag_venta);
        row.getCell(3).numFmt = T3;
        [4, 5, 6].forEach((x) => { row.getCell(x).numFmt = COP; });
        [7, 8].forEach((x) => { row.getCell(x).numFmt = T2; });
    });
    const rt = 4 + viajes.length, a = 4, z = rt - 1;
    const tot = ws.getRow(rt);
    tot.getCell(1).value = 'TOTAL';
    const s: [number, string, number, string][] = [[3, 'C', n(k.concentrado_t), T3], [4, 'D', n(k.valor_con_gastos), COP], [5, 'E', n(k.maquila), COP],
        [6, 'F', n(k.total), COP], [7, 'G', n(k.gramos_au_venta), T2], [8, 'H', n(k.gramos_ag_venta), T2]];
    for (const [col, L, v, fmt] of s) { tot.getCell(col).value = fx(`SUM(${L}${a}:${L}${z})`, v); tot.getCell(col).numFmt = fmt; }
    estiloTotal(tot, VERDE);

    let rr = rt + 2;
    seccion(ws, rr++, 'Recuperación Au');
    const c = g.conciliacion;
    const rC = rr, rV = rr + 1, rP = rr + 2;
    ws.getCell(rC, 1).value = 'Gramos comprados'; ws.getCell(rC, 2).value = n(c.gramos_au_comprados);
    ws.getCell(rV, 1).value = 'Gramos vendidos'; ws.getCell(rV, 2).value = fx(`G${rt}`, n(c.gramos_au_vendidos));
    ws.getCell(rP, 1).value = '% recuperación (Au)'; ws.getCell(rP, 2).value = fx(`IFERROR(B${rV}/B${rC},0)`, n(c.pct_recuperacion_au) / 100);
    ws.getCell(rC, 2).numFmt = T2; ws.getCell(rV, 2).numFmt = T2; ws.getCell(rP, 2).numFmt = PCT;
    ws.columns.forEach((col, i) => { col.width = i === 0 ? 26 : 16; });
}

// ------------------------------------------------------------------------------------------ DETALLADO
function hojaDetallado(wb: ExcelJS.Workbook, d: any, modo: string): void {
    const ws = wb.addWorksheet(nombreHoja(wb, `DET ${d.lote.codigo}`));
    titulo(ws, `DETALLADO — LOTE ${d.lote.codigo}`);
    ws.getCell('A2').value = 'Amarillo = se digita; lo demás se calcula con fórmulas. INF y COSTEO conservan los valores calculados por el sistema.';
    ws.getCell('A2').font = { italic: true, color: { argb: 'FF7F7F7F' } };
    cabecera(ws, 3, ['N° VOLQUETA', 'FECHA', 'MINERO', 'PESO LLEGA A PLANTA (t)', '% HUMEDAD', 'TON HUMEDAD', 'TENOR (g/t)', 'TOTAL SECO (t)', 'TOTAL GRAMOS',
        'PRECIO POR GRAMO', 'PRECIO TOTAL', 'EXCEDENTE', 'VOLQUETA (FLETE)', 'CARGUE', 'PESADA', 'TOTAL MATERIAL', 'FRACCIÓN EN LOTE']);

    const vq: any[] = d.volquetas, t = d.totales_volquetas, p = d.parametros_reparto, m = d.merma;
    const total = Math.max(vq.length + 3, 10);
    const rt = 4 + total;
    const entrada = (row: ExcelJS.Row, cols: number[]) => cols.forEach((c) => { row.getCell(c).fill = relleno(AMARILLO); });
    let sumHum = 0;
    for (let k = 0; k < total; k++) {
        const r = 4 + k, v = vq[k], row = ws.getRow(r);
        if (v) {
            row.getCell(1).value = v.numero_volqueta;
            row.getCell(2).value = fechaExcel(dia(v.fecha));
            row.getCell(3).value = [v.minero, v.mina].filter(Boolean).join(' · ');
            row.getCell(4).value = n(v.peso); row.getCell(5).value = n(v.humedad); row.getCell(7).value = n(v.tenor);
            row.getCell(10).value = n(v.precio_por_gramo); row.getCell(12).value = n(v.excedente);
            row.getCell(13).value = n(v.flete); row.getCell(14).value = n(v.cargue); row.getCell(15).value = n(v.pesada);
            row.getCell(17).value = n(v.fraccion_en_lote);
            sumHum += n(v.ton_humedad);
        }
        entrada(row, [1, 2, 3, 4, 5, 7, 10, 12, 13, 14, 15, 17]);
        // Si hay precio por gramo, el precio total se recalcula; si no (compra por tonelada) queda el valor que guardó el sistema.
        const fijo = v ? n(v.precio_total) : 0;
        const g = (x: any) => (v ? n(x) : '');
        row.getCell(6).value = fx(`IF(D${r}="","",D${r}*E${r})`, g(v?.ton_humedad));
        row.getCell(8).value = fx(`IF(D${r}="","",D${r}-F${r})`, g(v?.ton_seca));
        row.getCell(9).value = fx(`IF(D${r}="","",H${r}*G${r})`, g(v?.gramos));
        row.getCell(11).value = fx(`IF(D${r}="","",IF(J${r}>0,J${r}*I${r},${fijo}))`, g(v?.precio_total));
        row.getCell(16).value = fx(`IF(D${r}="","",K${r}+L${r}+M${r}+N${r}+O${r})`, g(v?.total_material));
        row.getCell(2).numFmt = FECHA; row.getCell(5).numFmt = PCT; row.getCell(17).numFmt = '0.00';
        [4, 7, 9].forEach((c) => { row.getCell(c).numFmt = T2; });
        [6, 8].forEach((c) => { row.getCell(c).numFmt = T3; });
        [10, 11, 12, 13, 14, 15, 16].forEach((c) => { row.getCell(c).numFmt = COP; });
    }
    const a = 4, z = rt - 1;
    const tot = ws.getRow(rt);
    tot.getCell(1).value = 'TOTAL';
    const S = (col: string, v: number) => fx(`SUM(${col}${a}:${col}${z})`, v);
    tot.getCell(4).value = S('D', n(t.peso)); tot.getCell(6).value = S('F', sumHum); tot.getCell(8).value = S('H', n(t.ton_seca));
    tot.getCell(9).value = S('I', n(t.gramos));
    tot.getCell(5).value = fx(`IFERROR(F${rt}/D${rt},"")`, n(t.peso) ? sumHum / n(t.peso) : '');
    tot.getCell(7).value = fx(`IFERROR(I${rt}/H${rt},"")`, n(t.ton_seca) ? n(t.gramos) / n(t.ton_seca) : '');
    tot.getCell(10).value = fx(`IFERROR(K${rt}/I${rt},"")`, n(t.gramos) ? n(t.precio_total) / n(t.gramos) : '');
    tot.getCell(11).value = S('K', n(t.precio_total)); tot.getCell(12).value = S('L', n(t.excedente)); tot.getCell(13).value = S('M', n(t.flete));
    tot.getCell(14).value = S('N', n(t.cargue)); tot.getCell(15).value = S('O', n(t.pesada)); tot.getCell(16).value = S('P', n(t.total_material));
    tot.getCell(5).numFmt = PCT;
    [4, 7, 9].forEach((c) => { tot.getCell(c).numFmt = T2; });
    [6, 8].forEach((c) => { tot.getCell(c).numFmt = T3; });
    [10, 11, 12, 13, 14, 15, 16].forEach((c) => { tot.getCell(c).numFmt = COP; });
    estiloTotal(tot, VERDE);

    // ¿Se puede reconstruir todo con fórmulas de esta hoja? Solo si cada volqueta aportó exactamente todo su
    // material seco al lote (fracción 1) y no hay filtro por minero (si no, el servicio reparte con proporciones que la hoja no ve).
    const completo = vq.every((v) => Math.abs(n(v.fraccion_en_lote) - 1) < 0.0001) && n(p.parte_minero ?? 1) >= 0.9999;
    const vivo = completo && modo === 'proporcional';

    const pone = (r: number, etiqueta: string, valor: any, fmt: string, entradaAmarilla = false) => {
        ws.getCell(r, 1).value = etiqueta;
        ws.getCell(r, 4).value = valor;
        ws.getCell(r, 4).numFmt = fmt;
        if (entradaAmarilla) ws.getCell(r, 4).fill = relleno(AMARILLO);
    };

    let r = rt + 2;
    seccion(ws, r++, 'MATERIAL PRIMARIO PARA MAQUILA');
    const rPrim = r, rVend = r + 1, rQueda = r + 2, rTot = r + 3, rPorT = r + 4;
    pone(rPrim, 'TONELADAS COMPRADAS SECAS', completo ? fx(`H${rt}`, n(p.material_primario_seco_t)) : n(p.material_primario_seco_t), T3, !completo);
    pone(rVend, 'CONCENTRADO SECO VENDIDO (t)', n(p.vendido_t), T3, true);
    pone(rQueda, 'CONCENTRADO SECO QUE QUEDA EN PLANTA (t)', n(p.queda_t), T3, true);
    pone(rTot, 'TOTAL CONCENTRADO (t)', completo ? fx(`D${rVend}+D${rQueda}`, n(p.denominador_concentrado_t)) : n(p.denominador_concentrado_t), T3);
    pone(rPorT, 'MATERIAL PRIMARIO GASTADO POR 1 t DE CONCENTRADO', fx(`IFERROR(D${rPrim}/D${rTot},0)`, n(p.material_primario_por_t_concentrado)), T3);
    r = rPorT + 2;

    seccion(ws, r++, 'COSTO');
    const rCosto = r, rCostoT = r + 1, rMaq = r + 2, rMaqT = r + 3;
    pone(rCosto, 'COSTO TOTAL DEL MATERIAL DEL LOTE', n(p.costo_material_lote), COP, true);
    pone(rCostoT, 'COSTO POR t DE CONCENTRADO', fx(`IFERROR(D${rCosto}/D${rTot},0)`, n(p.costo_por_t_concentrado)), COP);
    pone(rMaq, 'MAQUILA DEL LOTE', n(p.maquila_lote), COP, true);
    pone(rMaqT, 'MAQUILA POR t DE CONCENTRADO', fx(`IFERROR(D${rMaq}/D${rTot},0)`, n(p.maquila_por_t_concentrado)), COP);
    r = rMaqT + 2;

    // Gramos comprados se define antes del reparto porque el reparto lo usa.
    const rep: any[] = d.reparto;
    const rRepH = r + 1;
    const rGram = rRepH + 1 + rep.length + 1 + 2;   // fila de "GRAMOS Y MERMA" (después del reparto + total)
    const rComp = rGram + 1, rVendG = rGram + 2, rQuedaG = rGram + 3, rMerma = rGram + 4, rPct = rGram + 5;

    seccion(ws, r, 'REPARTO ENTRE VIAJES');
    cabecera(ws, rRepH, ['VIAJE', 'FECHA', 'VENDIDO (t)', 'COSTO', 'MAQUILA', 'TOTAL', 'GRAMOS AU', 'GRAMOS AG', 'GRAMOS COMPRADOS', 'MERMA AU (g)', '% MERMA'], AZUL, 30);
    const f0 = rRepH + 1;
    rep.forEach((x, i) => {
        const rr = f0 + i, row = ws.getRow(rr);
        const remanente = !!x.es_remanente;
        row.getCell(1).value = remanente ? `${x.viaje} (remanente)` : x.viaje;
        row.getCell(2).value = fechaExcel(dia(x.fecha)); row.getCell(2).numFmt = FECHA;
        row.getCell(3).value = n(x.vendido_t); row.getCell(3).numFmt = T3;
        if (!remanente) {
            row.getCell(4).value = vivo ? fx(`$D$${rCostoT}*C${rr}`, n(x.costo)) : n(x.costo);
            row.getCell(5).value = vivo ? fx(`$D$${rMaqT}*C${rr}`, n(x.maquila)) : n(x.maquila);
            row.getCell(6).value = fx(`D${rr}+E${rr}`, n(x.total));
            row.getCell(7).value = n(x.gramos_au); row.getCell(8).value = n(x.gramos_ag);
            row.getCell(9).value = vivo ? fx(`IFERROR($D$${rComp}/$D$${rTot},0)*C${rr}`, n(x.gramos_comprados)) : n(x.gramos_comprados);
            row.getCell(10).value = fx(`I${rr}-G${rr}`, n(x.merma_au));
            row.getCell(11).value = fx(`IFERROR(J${rr}/I${rr},0)`, n(x.pct_merma_au) / 100);
        } else {
            row.getCell(7).value = n(x.gramos_au);
        }
        [4, 5, 6].forEach((c) => { row.getCell(c).numFmt = COP; });
        [7, 8, 9, 10].forEach((c) => { row.getCell(c).numFmt = T2; });
        row.getCell(11).numFmt = PCT;
    });
    const fz = f0 + rep.length - 1;
    const rRepT = f0 + rep.length;
    const reales = rep.filter((x) => !x.es_remanente);
    const sm = (k: string) => reales.reduce((s, x) => s + n(x[k]), 0);
    const trow = ws.getRow(rRepT);
    trow.getCell(1).value = 'TOTAL';
    if (rep.length) {
        const defs: [number, string, number, string][] = [[3, 'C', rep.reduce((s, x) => s + n(x.vendido_t), 0), T3], [4, 'D', sm('costo'), COP], [5, 'E', sm('maquila'), COP],
            [6, 'F', sm('total'), COP], [7, 'G', rep.reduce((s, x) => s + n(x.gramos_au), 0), T2], [8, 'H', sm('gramos_ag'), T2], [9, 'I', sm('gramos_comprados'), T2], [10, 'J', sm('merma_au'), T2]];
        for (const [c, L, v, fmt] of defs) { trow.getCell(c).value = fx(`SUM(${L}${f0}:${L}${fz})`, v); trow.getCell(c).numFmt = fmt; }
    }
    estiloTotal(trow, VERDE);

    seccion(ws, rGram, 'GRAMOS Y MERMA');
    pone(rComp, 'GRAMOS AU COMPRADOS Y PAGADOS', completo ? fx(`I${rt}`, n(m.gramos_au_comprados)) : n(m.gramos_au_comprados), T2, !completo);
    pone(rVendG, 'GRAMOS AU VENDIDOS (suma del reparto, sin remanentes)',
        rep.length ? fx(`SUMIF(A${f0}:A${fz},"<>*(remanente)",G${f0}:G${fz})`, n(m.gramos_au_vendidos)) : n(m.gramos_au_vendidos), T2);
    pone(rQuedaG, 'GRAMOS AU QUE QUEDAN PARA EL PRÓXIMO VIAJE', n(m.gramos_au_quedan), T2, true);
    pone(rMerma, 'GRAMOS MERMA', fx(`D${rComp}-D${rVendG}-D${rQuedaG}`, n(m.merma_au)), T2);
    pone(rPct, '% MERMA', fx(`IFERROR(D${rMerma}/D${rComp},0)`, n(m.pct_merma_au) / 100), PCT);

    ws.columns.forEach((c, i) => { c.width = i === 0 ? 34 : i === 2 ? 30 : 16; });
    ws.views = [{ state: 'frozen', ySplit: 3, xSplit: 1 }];
}

// ------------------------------------------------------------------------------------------- libro
export function construirReporteViaje(r: any): ExcelJS.Workbook {
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Molinos ERP';
    const viajes: any[] = r.viajes ?? [];
    if (viajes.length === 0) {
        // Sin viajes: hojas de la plantilla listas para llenar a mano (no un error).
        hojaInf(wb, null);
        hojaCosteo(wb, null);
    }
    for (const vj of viajes) { hojaInf(wb, vj); hojaCosteo(wb, vj); }
    if (viajes.length > 1) hojaConsolidado(wb, r);
    const modo = r.filtros?.maquila ?? 'proporcional';
    for (const d of r.detallados ?? []) hojaDetallado(wb, d, modo);
    wb.calcProperties.fullCalcOnLoad = true;
    return wb;
}

export function nombreArchivoReporte(r: any): string {
    const nums = (r.viajes ?? []).map((v: any) => String(v.viaje.numero_viaje)).join('+').slice(0, 60);
    return `REPORTE VIAJE ${nums || 'SIN VIAJES'}.xlsx`;
}
