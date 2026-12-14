import ExcelJS from 'exceljs';

// Piezas compartidas por los dos libros (costeo anual y reporte de viaje).

export const T2 = '#,##0.00';
export const T3 = '#,##0.000';
export const COP = '"$"#,##0';
export const PCT = '0.0%';
export const FECHA = 'dd/mm/yyyy';

export const BORDE = { style: 'thin' as const, color: { argb: 'FFBFBFBF' } };
export const BORDES = { top: BORDE, bottom: BORDE, left: BORDE, right: BORDE };

export const relleno = (argb: string): ExcelJS.Fill => ({ type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${argb}` } });

export const n = (x: any): number => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
export const div = (a: number, b: number): number => (b ? a / b : 0);

// Fórmula con su resultado ya calculado: así el archivo muestra números aunque el visor no recalcule
// (vista previa, Python, etc.). Excel igual recalcula al abrir (fullCalcOnLoad).
export const fx = (formula: string, result: number | string | null): ExcelJS.CellFormulaValue =>
    ({ formula, result: result === null ? undefined : result } as ExcelJS.CellFormulaValue);

// YYYY-MM-DD. Una Date de la BD (mysql2 la crea a medianoche LOCAL) se lee con getters locales;
// un texto ISO se corta. Así el día nunca se corre por zona horaria.
export function dia(v: any): string {
    if (!v) return '';
    if (v instanceof Date) {
        const p = (x: number) => String(x).padStart(2, '0');
        return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    }
    return String(v).slice(0, 10);
}

// Fecha para celda Excel: mediodía UTC, para que dd/mm/yyyy muestre el mismo día en cualquier zona.
export const fechaExcel = (s: string): Date | null => (s ? new Date(`${s}T12:00:00Z`) : null);

// Nombre de hoja válido (≤31, sin \ / ? * [ ] :) y único dentro del libro.
export function nombreHoja(wb: ExcelJS.Workbook, base: string): string {
    const limpio = base.replace(/[\\/?*[\]:]/g, '-').trim().slice(0, 31) || 'HOJA';
    let nombre = limpio, k = 2;
    while (wb.getWorksheet(nombre)) {
        const suf = ` (${k++})`;
        nombre = limpio.slice(0, 31 - suf.length) + suf;
    }
    return nombre;
}

export function fila(ws: ExcelJS.Worksheet, r: number, fn: (row: ExcelJS.Row) => void): ExcelJS.Row {
    const row = ws.getRow(r);
    fn(row);
    return row;
}

export const estiloTotal = (row: ExcelJS.Row, color: string): void =>
    row.eachCell({ includeEmpty: true }, (c) => { c.font = { bold: true }; c.fill = relleno(color); });
