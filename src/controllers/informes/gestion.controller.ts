import { Request, Response } from 'express';
import { IGestionService } from '../../ports/informes/service_port/gestion.service.interface';
import { rangoDesdeQuery } from './informes.controller';
import { fail } from '../../errors/responder';

const ok = (res: Response, data: any) => res.status(200).json({ success: true, data });

export class GestionController {
    constructor(private service: IGestionService) {}

    // GET /informes/dashboard/{gastos,ingresos,prestamos,impuestos,resumen-financiero}?desde=&hasta=
    public gastos    = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardGastos(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public ingresos  = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardIngresos(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public prestamos = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardPrestamos(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public impuestos = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.dashboardImpuestos(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
    public resumen   = async (req: Request, res: Response): Promise<void> => { try { ok(res, await this.service.resumenFinanciero(rangoDesdeQuery(req.query))); } catch (e) { fail(res, e); } };
}
