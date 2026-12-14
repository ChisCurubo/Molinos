import ExcelJS from 'exceljs';
import { BORDES, FECHA, PCT, T2, T3, dia, estiloTotal, fechaExcel, fx, n, relleno } from './comun';

// "RESUMEN DE MATERIALES PARA COSTEO {año}". Portado de claude-dessing/src/utils/costeoMaterial.ts
// (mismas hojas, columnas, colores y formatos), con los datos leídos directo de la BD.

const MESES = ['ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO', 'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE'];
const PALETA = ['92D050', 'FFE699', 'BFCD03', 'F4B183', 'A9F3FD', '79AFFF', 'C9B1FF', 'FFB3C7', 'C0B1A4', 'A8E6CF', 'FFD966', 'B4C7E7'];
const MIN_FILAS = 25;
const FILAS_LIBRES = 5;
const VERDE = '1F5F4A';

const HEADERS = [
    'N° DE VOLQUETA', 'FECHA', 'PROCEDENCIA', 'PESO LLEGA A LA PLANTA (t)', '% DE HUMEDAD', 'TONELADAS DE HUMEDAD', 'TENOR (gr/t)',
    'TOTAL MATERIAL SECO (t)', 'TOTAL GRAMOS', 'PRECIO POR GRAMO', 'PRECIO POR TONELADA', 'PRECIO TOTAL', 'EXCEDENTE', 'TOTAL',
    'VOLQUETA', 'CARGUE', 'PESADA', 'TOTAL MATERIAL', 'VIAJE',
];
const ANCHOS = [14, 12, 34, 16, 11, 14, 11, 16, 14, 14, 16, 16, 14, 16, 14, 12, 12, 18, 14];

interface FilaCosteo {
    numero: number | string; fecha: string; procedencia: string; peso: number; humedad: number; tenor: number;
    precioGramo: number; precioTon: number; excedente: number; volqueta: number; cargue: number; pesada: number; viaje: string;
}
interface FilaCrudo { numero: number | string; fecha: string; procedencia: string; peso: number; humedad: number; tenor: number; disponible: number }
interface FilaConcentrado { codigo: string; estado: string; ubicacion: string; fecha: string; toneladasSeco: number; disponible: number; tenor: number }

const fraccion = (pct: unknown): number => { const h = n(pct); return h > 1 ? h / 100 : h; };
const procedenciaDe = (minero: string | null, alias: string | null, mina: string | null): string =>
    [alias || minero, mina].filter(Boolean).join(' ').toUpperCase() || 'SIN MINERO';

function aFila(d: any): FilaCosteo {
    const seco = n(d.total_material_seco);
    let precioGramo = n(d.precio_por_gramo);
    let precioTon = n(d.precio_por_tonelada);
    // Si el sistema solo guarda el precio total, se deja la tarifa implícita para que la fórmula cuadre.
    if (!precioGramo && !precioTon && n(d.precio_total) > 0 && seco > 0) precioTon = n(d.precio_total) / seco;
    return {
        numero: d.numero_volqueta, fecha: dia(d.fecha_llegada), procedencia: procedenciaDe(d.minero, d.minero_alias, d.mina),
        peso: n(d.peso_llegada_planta), humedad: fraccion(d.porcentaje_humedad), tenor: n(d.tenor), precioGramo, precioTon,
        excedente: n(d.excedente_calculado), volqueta: n(d.costo_volqueta), cargue: n(d.costo_cargue), pesada: n(d.costo_bascula),
        viaje: d.viajes ?? '',
    };
}

// Los mismos cálculos que las fórmulas de la hoja (para dejar el resultado en caché).
function calc(f?: FilaCosteo) {
    const D = f?.peso ?? 0, E = f?.humedad ?? 0, G = f?.tenor ?? 0, J = f?.precioGramo ?? 0, K = f?.precioTon ?? 0;
    const M = f?.excedente ?? 0, O = f?.volqueta ?? 0, P = f?.cargue ?? 0, Q = f?.pesada ?? 0;
    const F = D * E, H = D - F, I = H * G, L = J > 0 ? J * I : K * H, N = L + M, R = N + O + P + Q;
    return { D, F, H, I, L, M, N, O, P, Q, R };
}

const colorDe = (nombre: string): string => {
    let h = 0;
    for (const ch of nombre) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return PALETA[h % PALETA.length];
};

function cabecera(ws: ExcelJS.Worksheet, fila: number, titulos: string[]): void {
    const r = ws.getRow(fila);
    titulos.forEach((t, i) => {
        const c = r.getCell(i + 1);
        c.value = t;
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = relleno(VERDE);
        c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });
    r.height = 32;
}

function hojaMes(wb: ExcelJS.Workbook, nombre: string, filas: FilaCosteo[], color: (n: string) => string | null): void {
    const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 3, xSplit: 3 }] });
    ws.mergeCells(1, 1, 1, HEADERS.length);
    ws.getCell('A1').value = `COSTEO DE MATERIAL — ${nombre} (volquetas en viajes enviados)`;
    ws.getCell('A1').font = { bold: true, size: 14 };
    cabecera(ws, 3, HEADERS);
    ANCHOS.forEach((w, i) => { ws.getColumn(i + 1).width = w; });

    const total = Math.max(filas.length + FILAS_LIBRES, MIN_FILAS);
    const acum: Record<string, number> = { D: 0, F: 0, H: 0, I: 0, L: 0, M: 0, N: 0, O: 0, P: 0, Q: 0, R: 0 };
    for (let k = 0; k < total; k++) {
        const r = 4 + k;
        const f = filas[k];
        const row = ws.getRow(r);
        if (f) {
            row.getCell(1).value = f.numero;
            row.getCell(2).value = fechaExcel(f.fecha);
            row.getCell(3).value = f.procedencia;
            row.getCell(4).value = f.peso;
            row.getCell(5).value = f.humedad;
            row.getCell(7).value = f.tenor;
            if (f.precioGramo) row.getCell(10).value = f.precioGramo;
            if (f.precioTon) row.getCell(11).value = f.precioTon;
            row.getCell(13).value = f.excedente || null;
            row.getCell(15).value = f.volqueta || null;
            row.getCell(16).value = f.cargue || null;
            row.getCell(17).value = f.pesada || null;
            row.getCell(19).value = f.viaje;
            const col = color(f.procedencia);
            if (col) row.getCell(3).fill = relleno(col);
        }
        const v = calc(f);
        for (const k2 of Object.keys(acum)) acum[k2] += (v as any)[k2];
        row.getCell(6).value = fx(`D${r}*E${r}`, v.F);
        row.getCell(8).value = fx(`D${r}-F${r}`, v.H);
        row.getCell(9).value = fx(`H${r}*G${r}`, v.I);
        row.getCell(12).value = fx(`IF(J${r}>0,J${r}*I${r},K${r}*H${r})`, v.L);
        row.getCell(14).value = fx(`L${r}+M${r}`, v.N);
        row.getCell(18).value = fx(`N${r}+O${r}+P${r}+Q${r}`, v.R);
        row.getCell(2).numFmt = FECHA;
        row.getCell(5).numFmt = PCT;
        [4, 6, 8].forEach((c) => { row.getCell(c).numFmt = T3; });
        [7, 9].forEach((c) => { row.getCell(c).numFmt = T2; });
        [10, 11, 12, 13, 14, 15, 16, 17, 18].forEach((c) => { row.getCell(c).numFmt = '#,##0'; });
        for (let c = 1; c <= HEADERS.length; c++) row.getCell(c).border = BORDES;
    }

    const rt = 4 + total;
    const tot = ws.getRow(rt);
    tot.getCell(1).value = 'TOTALES';
    for (const c of Object.keys(acum)) {
        tot.getCell(c).value = fx(`SUM(${c}4:${c}${rt - 1})`, acum[c]);
        tot.getCell(c).numFmt = T2;
    }
    estiloTotal(tot, 'E8F3EE');
}

function hojaIdentidad(wb: ExcelJS.Workbook, mineros: string[], filas: FilaCosteo[]): number {
    const ws = wb.addWorksheet('IDENTIDAD MINERO', { properties: { tabColor: { argb: `FF${VERDE}` } } });
    ws.getColumn(1).width = 44; ws.getColumn(2).width = 22; ws.getColumn(3).width = 22;
    cabecera(ws, 1, ['MINERO / MINA', 'TOTAL MATERIAL AÑO', 'GRAMOS AÑO']);
    const nFilas = Math.max(mineros.length + FILAS_LIBRES, 15);
    for (let k = 0; k < nFilas; k++) {
        const r = 2 + k;
        const nombre = mineros[k];
        const c = ws.getCell(r, 1);
        if (nombre) { c.value = nombre; c.fill = relleno(colorDe(nombre)); }
        c.font = { bold: true };
        const mat = nombre ? filas.filter((f) => f.procedencia === nombre).reduce((s, f) => s + calc(f).R, 0) : 0;
        const gr = nombre ? filas.filter((f) => f.procedencia === nombre).reduce((s, f) => s + calc(f).I, 0) : 0;
        ws.getCell(r, 2).value = fx(`'RESUMEN'!N${3 + k}`, mat);
        ws.getCell(r, 3).value = fx(`'RESUMEN'!N${6 + nFilas + k}`, gr);
        ws.getCell(r, 2).numFmt = ws.getCell(r, 3).numFmt = '#,##0';
    }
    return nFilas;
}

function hojaResumen(wb: ExcelJS.Workbook, mineros: string[], nFilas: number, anio: number, filas: FilaCosteo[]): void {
    const ws = wb.addWorksheet('RESUMEN');
    ws.getColumn(1).width = 40;
    for (let c = 2; c <= 14; c++) ws.getColumn(c).width = 15;
    // Dos bloques con la misma forma: costo total de material (col R) y gramos (col I).
    const bloques: [string, 'R' | 'I'][] = [[`TOTAL MATERIAL ${anio} (COP)`, 'R'], [`TOTAL GRAMOS ${anio}`, 'I']];
    bloques.forEach(([titulo, col], b) => {
        const base = b === 0 ? 1 : nFilas + 3 + 1;
        ws.getCell(base, 1).value = titulo;
        ws.getCell(base, 1).font = { bold: true, size: 13 };
        cabecera(ws, base + 1, ['MINERO / MINA', ...MESES.map((m) => m.slice(0, 3)), 'TOTAL']);
        const porMes = new Array(12).fill(0);
        for (let k = 0; k < nFilas; k++) {
            const r = base + 2 + k;
            const celdaNombre = ws.getCell(r, 1);
            celdaNombre.value = mineros[k] ?? null;
            if (mineros[k]) celdaNombre.fill = relleno(colorDe(mineros[k]));
            let totalFila = 0;
            MESES.forEach((m, i) => {
                const suma = mineros[k]
                    ? filas.filter((f) => f.procedencia === mineros[k] && Number(f.fecha.slice(5, 7)) === i + 1).reduce((s, f) => s + calc(f)[col], 0)
                    : 0;
                porMes[i] += suma; totalFila += suma;
                const c = ws.getCell(r, 2 + i);
                c.value = fx(`IF($A${r}="",0,SUMIF('${m}'!$C:$C,$A${r},'${m}'!$${col}:$${col}))`, suma);
                c.numFmt = '#,##0';
            });
            ws.getCell(r, 14).value = fx(`SUM(B${r}:M${r})`, totalFila);
            ws.getCell(r, 14).numFmt = '#,##0';
            ws.getCell(r, 14).font = { bold: true };
        }
        const rt = base + 2 + nFilas;
        ws.getCell(rt, 1).value = 'TOTAL';
        for (let c = 2; c <= 14; c++) {
            const L = ws.getColumn(c).letter;
            ws.getCell(rt, c).value = fx(`SUM(${L}${base + 2}:${L}${rt - 1})`, c === 14 ? porMes.reduce((s, x) => s + x, 0) : porMes[c - 2]);
            ws.getCell(rt, c).numFmt = '#,##0';
        }
        estiloTotal(ws.getRow(rt), 'E8F3EE');
    });
}

function hojaInventario(wb: ExcelJS.Workbook, crudo: FilaCrudo[], conc: FilaConcentrado[], color: (n: string) => string | null): void {
    const ws = wb.addWorksheet('INVENTARIO', { properties: { tabColor: { argb: 'FFB45309' } } });
    [14, 12, 34, 16, 11, 16, 11, 18, 16, 16].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    const hoy = new Date().toLocaleDateString('es-CO');

    ws.getCell('A1').value = `INVENTARIO EN PLANTA — al ${hoy}`;
    ws.getCell('A1').font = { bold: true, size: 14 };
    ws.getCell('A2').value = 'A) Material crudo en planta (sin procesar o procesado a medias)';
    ws.getCell('A2').font = { bold: true };
    cabecera(ws, 3, ['N° DE VOLQUETA', 'FECHA', 'PROCEDENCIA', 'PESO LLEGA A LA PLANTA (t)', '% DE HUMEDAD', 'TOTAL MATERIAL SECO DISPONIBLE (t)', 'TENOR (gr/t)', 'TOTAL GRAMOS']);
    const nA = Math.max(crudo.length + FILAS_LIBRES, 15);
    let sD = 0, sF = 0, sH = 0;
    for (let k = 0; k < nA; k++) {
        const r = 4 + k;
        const f = crudo[k];
        const row = ws.getRow(r);
        if (f) {
            row.getCell(1).value = f.numero;
            row.getCell(2).value = fechaExcel(f.fecha);
            row.getCell(3).value = f.procedencia;
            row.getCell(4).value = f.peso;
            row.getCell(5).value = f.humedad;
            row.getCell(6).value = f.disponible;
            row.getCell(7).value = f.tenor;
            const col = color(f.procedencia);
            if (col) row.getCell(3).fill = relleno(col);
        }
        const h = (f?.disponible ?? 0) * (f?.tenor ?? 0);
        sD += f?.peso ?? 0; sF += f?.disponible ?? 0; sH += h;
        row.getCell(8).value = fx(`F${r}*G${r}`, h);
        row.getCell(2).numFmt = FECHA;
        row.getCell(5).numFmt = PCT;
        [4, 6].forEach((c) => { row.getCell(c).numFmt = T3; });
        [7, 8].forEach((c) => { row.getCell(c).numFmt = T2; });
    }
    const rt = 4 + nA;
    ws.getCell(rt, 1).value = 'TOTALES';
    const totA: Record<string, number> = { D: sD, F: sF, H: sH };
    for (const c of ['D', 'F', 'H']) { ws.getCell(`${c}${rt}`).value = fx(`SUM(${c}4:${c}${rt - 1})`, totA[c]); ws.getCell(`${c}${rt}`).numFmt = T2; }
    estiloTotal(ws.getRow(rt), 'E8F3EE');

    const b0 = rt + 3;
    ws.getCell(b0, 1).value = 'B) Concentrado procesado que aún no ha salido en un viaje';
    ws.getCell(b0, 1).font = { bold: true };
    cabecera(ws, b0 + 1, ['LOTE', 'FECHA INICIO', 'ESTADO', 'UBICACIÓN', 'TON SECAS', 'TON DISPONIBLES', 'TENOR Au (gr/t)', 'GRAMOS Au DISPONIBLES']);
    const nB = Math.max(conc.length + FILAS_LIBRES, 8);
    let sE = 0, sF2 = 0, sH2 = 0;
    for (let k = 0; k < nB; k++) {
        const r = b0 + 2 + k;
        const f = conc[k];
        const row = ws.getRow(r);
        if (f) {
            row.getCell(1).value = f.codigo;
            row.getCell(2).value = fechaExcel(f.fecha);
            row.getCell(3).value = f.estado;
            row.getCell(4).value = f.ubicacion;
            row.getCell(5).value = f.toneladasSeco;
            row.getCell(6).value = f.disponible;
            row.getCell(7).value = f.tenor;
        }
        const h = (f?.disponible ?? 0) * (f?.tenor ?? 0);
        sE += f?.toneladasSeco ?? 0; sF2 += f?.disponible ?? 0; sH2 += h;
        row.getCell(8).value = fx(`F${r}*G${r}`, h);
        row.getCell(2).numFmt = FECHA;
        [5, 6].forEach((c) => { row.getCell(c).numFmt = T3; });
        [7, 8].forEach((c) => { row.getCell(c).numFmt = T2; });
    }
    const rt2 = b0 + 2 + nB;
    ws.getCell(rt2, 1).value = 'TOTALES';
    const totB: Record<string, number> = { E: sE, F: sF2, H: sH2 };
    for (const c of ['E', 'F', 'H']) { ws.getCell(`${c}${rt2}`).value = fx(`SUM(${c}${b0 + 2}:${c}${rt2 - 1})`, totB[c]); ws.getCell(`${c}${rt2}`).numFmt = T2; }
    estiloTotal(ws.getRow(rt2), 'E8F3EE');
}

export function construirCosteoAnual(anio: number, volquetas: any[], crudoRaw: any[], concRaw: any[]): ExcelJS.Workbook {
    const filas = volquetas.map(aFila);
    const crudo: FilaCrudo[] = crudoRaw.map((r) => ({
        numero: r.numero_volqueta, fecha: dia(r.fecha_llegada), procedencia: (r.mina ?? 'SIN MINA').toUpperCase(),
        peso: n(r.peso_llegada_planta), humedad: fraccion(r.porcentaje_humedad), tenor: n(r.tenor), disponible: n(r.disponible_seco),
    }));
    const concentrado: FilaConcentrado[] = concRaw.map((r) => ({
        codigo: r.codigo, estado: r.estado, ubicacion: r.ubicacion_canoa ?? '', fecha: dia(r.fecha_inicio),
        toneladasSeco: n(r.toneladas_seco), disponible: n(r.toneladas_disponibles), tenor: n(r.tenor_au),
    }));

    const wb = new ExcelJS.Workbook();
    wb.creator = 'Molinos ERP';
    const mineros = [...new Set([...filas.map((f) => f.procedencia), ...crudo.map((f) => f.procedencia)])].sort();
    const conocidos = new Set(mineros);
    const color = (nombre: string): string | null => (conocidos.has(nombre) ? colorDe(nombre) : null);

    const nFilas = hojaIdentidad(wb, mineros, filas);
    // Orden de pestañas: identidad, meses, resumen, inventario (ExcelJS las crea en orden de llamada).
    MESES.forEach((nombre, i) => hojaMes(wb, nombre, filas.filter((f) => Number(f.fecha.slice(5, 7)) === i + 1), color));
    hojaResumen(wb, mineros, nFilas, anio, filas);
    hojaInventario(wb, crudo, concentrado, color);
    wb.calcProperties.fullCalcOnLoad = true;
    return wb;
}
