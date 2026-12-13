import { Request, Response } from 'express';
import { IInformesService } from '../../ports/informes/service_port/informes.service.interface';
import { RangoFechas } from '../../ports/informes/repository_port/informes.repository.interface';
import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';

const ok = (res: Response, data: any) => res.status(200).json({ success: true, data });

const MAX_DIAS = 366 * 5;
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const parseFecha = (v: any, nombre: string): string | undefined => {
    if (v === undefined || v === '') return undefined;
    const s = String(v);
    const d = new Date(`${s}T00:00:00`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || iso(d) !== s) {
        throw AppError.peticionInvalida(`${nombre} debe ser una fecha válida con formato AAAA-MM-DD`);
    }
    return s;
};

// Sin parámetros: desde el día 1 de hace 5 meses hasta hoy (6 meses calendario, el actual incluido).
export function rangoDesdeQuery(q: any): RangoFechas {
    const hoy = new Date();
    const hasta = parseFecha(q.hasta, 'hasta') ?? iso(hoy);
    const desde = parseFecha(q.desde, 'desde') ?? iso(new Date(hoy.getFullYear(), hoy.getMonth() - 5, 1));
    if (desde > hasta) throw AppError.peticionInvalida('desde no puede ser posterior a hasta');
    const dias = (new Date(`${hasta}T00:00:00`).getTime() - new Date(`${desde}T00:00:00`).getTime()) / 86400000;
    if (dias > MAX_DIAS) throw AppError.peticionInvalida('El rango no puede superar 5 años');
    return { desde, hasta };
}

export class InformesController {
    constructor(private service: IInformesService) {}

    // GET /informes/dashboard/material?desde=&hasta=
    public material = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.dashboardMaterial(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); }
    };

    // GET /informes/dashboard/procesamiento?desde=&hasta=
    public procesamiento = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.dashboardProcesamiento(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); }
    };
}
