import { AppError } from '../errors/app-error';
import { fail } from '../errors/responder';

// Contrato ÚNICO de paginación del backend (para reutilizar en cualquier listado que crezca):
//   GET /ruta?pagina=2&por_pagina=20
//   → { success: true, data: [...], meta: { pagina, por_pagina, total, paginas } }
// `data` sigue siendo el arreglo de filas; la paginación viaja aparte en `meta`.

export const POR_PAGINA_DEFECTO = 20;
export const POR_PAGINA_MAX = 100;
export const LIMITE_LEGADO_MAX = 5000;

export interface Paginacion {
    limit: number;     // filas a leer
    offset: number;    // filas a saltar
}

export interface MetaPaginacion {
    pagina: number;
    por_pagina: number;
    total: number;
    paginas: number;
}

const entero = (v: unknown, nombre: string, min: number, max: number): number => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < min || n > max) {
        throw AppError.peticionInvalida(`${nombre} debe ser un entero entre ${min} y ${max}`);
    }
    return n;
};

/**
 * Lee la paginación de un query string.
 *  - `pagina` (desde 1) y `por_pagina` (1..100, default 20): el contrato nuevo.
 *  - `limit` / `offset` SIN `pagina` ni `por_pagina`: modo legado, para el front que aún pide "todo"
 *    (p. ej. limit=1000). Se respeta hasta LIMITE_LEGADO_MAX. Es transitorio: migrar al contrato nuevo.
 *  - Nada: página 1 de 20.
 */
export function leerPaginacion(q: Record<string, any>): Paginacion {
    const nuevo = q.pagina !== undefined || q.por_pagina !== undefined;
    const legado = q.limit !== undefined || q.offset !== undefined;

    if (!nuevo && legado) {
        return {
            limit: q.limit !== undefined ? entero(q.limit, 'limit', 1, LIMITE_LEGADO_MAX) : POR_PAGINA_DEFECTO,
            offset: q.offset !== undefined ? entero(q.offset, 'offset', 0, 10_000_000) : 0,
        };
    }
    const porPagina = q.por_pagina !== undefined && q.por_pagina !== '' ? entero(q.por_pagina, 'por_pagina', 1, POR_PAGINA_MAX) : POR_PAGINA_DEFECTO;
    const pagina = q.pagina !== undefined && q.pagina !== '' ? entero(q.pagina, 'pagina', 1, 1_000_000) : 1;
    return { limit: porPagina, offset: (pagina - 1) * porPagina };
}

export function armarMeta(total: number, p: Paginacion): MetaPaginacion {
    return {
        pagina: Math.floor(p.offset / p.limit) + 1,
        por_pagina: p.limit,
        total,
        paginas: Math.max(1, Math.ceil(total / p.limit)),
    };
}

/**
 * `orden=campo` (ascendente) u `orden=-campo` (descendente), validado contra una lista blanca
 * { campoPublico: 'expresion SQL' }. Nunca se arma SQL con texto del cliente.
 */
export function leerOrden(raw: unknown, permitidos: Record<string, string>, defecto: string): string {
    if (raw === undefined || raw === '') return defecto;
    const txt = String(raw);
    const desc = txt.startsWith('-');
    const campo = desc ? txt.slice(1) : txt;
    const expr = permitidos[campo];
    if (!expr) throw AppError.peticionInvalida(`orden inválido. Permitidos: ${Object.keys(permitidos).join(', ')}`);
    return `${expr} ${desc ? 'DESC' : 'ASC'}`;
}

// ───────────────────────────────────────────────────────────────────────────────────────────────
// Middleware `paginable()`: paginación opt-in para listados que hoy devuelven `{ success, data }`.
//  - Sin `pagina` ni `por_pagina` → NO toca nada (el front viejo sigue igual).
//  - Con ellos → filtra `q`, ordena `orden` (`campo:desc` | `-campo`), corta la página y agrega `meta`.
//  - Los totales/resumen que el controller devuelva junto a `data` quedan intactos (calculados sin recortar).
//  - `?totales=col1,col2` suma esas columnas sobre todo el filtro y las devuelve en `totales`.
// Modos:
//  - memoria (default): recorta el arreglo ya calculado. `campo` = propiedad de `data` con las filas
//    cuando `data` es un objeto (si hay una sola propiedad arreglo se detecta sola).
//  - sql (`{ sql: true }`): el endpoint ya pagina en SQL con page/limit; solo traduce pagina/por_pagina
//    → page/limit y reordena la respuesta al contrato nuevo ({ data: filas, meta }).
// shortcut: modo memoria carga todo el filtro en RAM antes de cortar; migrar a LIMIT/OFFSET en SQL
//           cuando un listado supere ~50k filas.
// ───────────────────────────────────────────────────────────────────────────────────────────────
const sinTildes = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const num = (v: any): number | null => typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' && !isNaN(+v) ? +v : null);
const cmp = (a: any, b: any): number => {
    if (a == null || b == null) return a == null ? (b == null ? 0 : -1) : 1;
    if (a instanceof Date || b instanceof Date) return +new Date(a) - +new Date(b);
    const x = num(a), y = num(b);
    return x !== null && y !== null ? x - y : String(a).localeCompare(String(b));
};

export function paginable(opt: { campo?: string; sql?: boolean } = {}) {
    return (req: any, res: any, next: any) => {
        const q = req.query;
        if (q.pagina === undefined && q.por_pagina === undefined) return next();
        let p: Paginacion;
        try {
            const por = q.por_pagina !== undefined && q.por_pagina !== '' ? entero(q.por_pagina, 'por_pagina', 1, POR_PAGINA_MAX) : POR_PAGINA_DEFECTO;
            const pag = q.pagina !== undefined && q.pagina !== '' ? entero(q.pagina, 'pagina', 1, 1_000_000) : 1;
            p = { limit: por, offset: (pag - 1) * por };
            // sql: traduce al page/limit que ya entiende el service. memoria: levanta el tope interno de
            // algunos repos (limit por defecto 1000) para que `total` cuente TODO el filtro.
            const extra = opt.sql ? { page: String(pag), limit: String(por) } : { limit: '100000', offset: '0' };
            Object.defineProperty(req, 'query', { value: { ...q, ...extra }, configurable: true, writable: true });
        } catch (e) {
            return fail(res, e);
        }

        const original = res.json.bind(res);
        res.json = (body: any) => {
            res.json = original;
            try {
                return original(opt.sql ? reordenarSql(body, opt.campo) : cortar(body, q, p, opt.campo));
            } catch (e) {
                return fail(res, e);
            }
        };
        next();
    };
}

function ubicarFilas(data: any, campo?: string): { filas: any[]; poner: (f: any[]) => any } | null {
    if (Array.isArray(data)) return { filas: data, poner: f => f };
    if (!data || typeof data !== 'object') return null;
    const k = campo ?? (Object.keys(data).filter(x => Array.isArray(data[x])).length === 1 ? Object.keys(data).find(x => Array.isArray(data[x])) : undefined);
    return k && Array.isArray(data[k]) ? { filas: data[k], poner: f => ({ ...data, [k]: f }) } : null;
}

function reordenarSql(body: any, campo?: string): any {
    const d = body?.data;
    if (!body?.success || !d?.pagination) return body;
    const u = ubicarFilas({ ...d, pagination: undefined }, campo);
    if (!u) return body;
    const { page, limit, total, total_pages } = d.pagination;
    return { ...body, data: u.filas, meta: { pagina: page, por_pagina: limit, total, paginas: total_pages } };
}

function cortar(body: any, query: Record<string, any>, p: Paginacion, campo?: string): any {
    if (!body?.success) return body;
    const u = ubicarFilas(body.data, campo);
    if (!u) return body;
    let filas = u.filas;

    const txt = query.q ? sinTildes(String(query.q).trim().slice(0, 60)) : '';
    if (txt) filas = filas.filter(r => sinTildes(Object.values(r ?? {}).filter(v => v != null && typeof v !== 'object').join(' ')).includes(txt));

    const claves = Object.keys(filas[0] ?? {});
    const ordenar: Array<[string, number]> = [];
    if (query.orden) {
        const m = String(query.orden).match(/^(-?)([\w.]+)(?::(asc|desc))?$/i);
        const campoOrd = m?.[2], desc = m ? (m[1] === '-' || m[3]?.toLowerCase() === 'desc') : false;
        if (!campoOrd || (filas.length && !claves.includes(campoOrd))) {
            throw AppError.peticionInvalida(`orden inválido. Usa campo:asc|desc. Permitidos: ${claves.join(', ')}`);
        }
        ordenar.push([campoOrd, desc ? -1 : 1]);
    } else {
        const f = claves.find(k => /^fecha/i.test(k)), id = claves.find(k => /^id(_|$)/i.test(k));
        if (f) ordenar.push([f, -1]);
        if (id) ordenar.push([id, -1]);
    }
    if (ordenar.length) filas = [...filas].sort((a, b) => { for (const [k, s] of ordenar) { const c = cmp(a[k], b[k]); if (c) return c * s; } return 0; });

    // ?totales=monto,valor_total → suma de esas columnas sobre TODO el filtro (no solo la página).
    let totales: Record<string, number> | undefined;
    if (query.totales) {
        totales = {};
        for (const c of String(query.totales).split(',').map(x => x.trim()).filter(Boolean)) {
            if (filas.length && !claves.includes(c)) throw AppError.peticionInvalida(`totales: columna inexistente '${c}'. Disponibles: ${claves.join(', ')}`);
            totales[c] = Math.round(filas.reduce((a, r) => a + (num(r[c]) ?? 0), 0) * 100) / 100;
        }
    }
    const total = filas.length;
    const pagina = filas.slice(p.offset, p.offset + p.limit);
    return { ...body, data: u.poner(pagina), meta: armarMeta(total, p), ...(totales && { totales }) };
}
