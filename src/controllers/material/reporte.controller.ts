import { Request, Response } from 'express';
import { IReporteService, FiltrosReporte } from '../../ports/material/reporte.interface';
import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';

const ok = (res: Response, data: any) => res.status(200).json({ success: true, data });

const idParam = (v: any, nombre: string): number => {
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0) throw AppError.peticionInvalida(`${nombre} inválido`);
    return id;
};

// Lee ids=1,2,3 (o ids=1&ids=2) y valida que sean enteros positivos.
const parseIds = (raw: any): number[] | undefined => {
    if (raw === undefined || raw === '') return undefined;
    const partes = (Array.isArray(raw) ? raw : [raw]).flatMap((x: any) => String(x).split(','));
    const ids = partes.map(s => s.trim()).filter(Boolean).map(Number);
    if (ids.some(i => !Number.isInteger(i) || i <= 0)) throw AppError.peticionInvalida('ids debe ser una lista de enteros positivos');
    return [...new Set(ids)];
};

const parseFecha = (v: any, nombre: string): string | undefined => {
    if (v === undefined || v === '') return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw AppError.peticionInvalida(`${nombre} debe tener formato AAAA-MM-DD`);
    return String(v);
};

export const filtrosReporte = (q: any): FiltrosReporte => ({
    ids: parseIds(q.ids),
    desde: parseFecha(q.desde, 'desde'),
    hasta: parseFecha(q.hasta, 'hasta'),
    id_minero: q.id_minero !== undefined && q.id_minero !== '' ? idParam(q.id_minero, 'id_minero') : undefined,
    maquila: q.maquila as any,
    detallado: q.detallado === '1' || q.detallado === 'true'
});

export class ReporteController {
    constructor(private service: IReporteService) {}

    // GET /material/reportes/viaje/:id
    public viaje = async (req: Request, res: Response): Promise<void> => {
        try {
            ok(res, await this.service.reporteViaje(idParam(req.params.id, 'ID de viaje'), filtrosReporte(req.query)));
        } catch (e) { fail(res, e); }
    };

    // GET /material/reportes/viajes?ids=1,2&desde=&hasta=
    public viajes = async (req: Request, res: Response): Promise<void> => {
        try {
            ok(res, await this.service.reporteViajes(filtrosReporte(req.query)));
        } catch (e) { fail(res, e); }
    };

    // GET /material/reportes/lote/:id
    public lote = async (req: Request, res: Response): Promise<void> => {
        try {
            ok(res, await this.service.detalladoLote(idParam(req.params.id, 'ID de lote')));
        } catch (e) { fail(res, e); }
    };

    // GET /material/reportes/minero/:id?desde=&hasta=
    public minero = async (req: Request, res: Response): Promise<void> => {
        try {
            ok(res, await this.service.detalladoMinero(
                idParam(req.params.id, 'ID de minero'),
                parseFecha(req.query.desde, 'desde'), parseFecha(req.query.hasta, 'hasta')));
        } catch (e) { fail(res, e); }
    };
}
