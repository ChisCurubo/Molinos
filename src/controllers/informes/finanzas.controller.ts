import { Request, Response } from 'express';
import { IFinanzasService } from '../../ports/informes/service_port/finanzas.service.interface';
import { rangoDesdeQuery } from './informes.controller';
import { fail } from '../../errors/responder';

const ok = (res: Response, data: any) => res.status(200).json({ success: true, data });

export class FinanzasController {
    constructor(private service: IFinanzasService) {}

    // GET /informes/dashboard/pagos?desde=&hasta=
    public pagos = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.dashboardPagos(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); }
    };

    // GET /informes/dashboard/nomina?desde=&hasta=
    public nomina = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.dashboardNomina(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); }
    };
}
