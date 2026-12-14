import { Request, Response } from 'express';
import { IAnaliticaService } from '../../ports/informes/service_port/analitica.service.interface';
import { rangoDesdeQuery } from './informes.controller';
import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';

const ok = (res: Response, data: any) => res.status(200).json({ success: true, data });

export class AnaliticaController {
    constructor(private service: IAnaliticaService) {}

    // GET /informes/trazabilidad/lote/:id
    public trazabilidadLote = async (req: Request, res: Response): Promise<void> => {
        try {
            const id = Number(req.params.id);
            if (!Number.isInteger(id) || id <= 0) throw AppError.peticionInvalida('ID de lote inválido');
            ok(res, await this.service.trazabilidadLote(id));
        } catch (e) { fail(res, e); }
    };

    // GET /informes/dashboard/{viajes,calidad,rentabilidad,ciclo,laboratorio}?desde=&hasta=
    public viajes       = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardViajes(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public calidad      = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardCalidad(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public rentabilidad = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardRentabilidad(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public ciclo        = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardCiclo(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public laboratorio  = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardLaboratorio(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
}
