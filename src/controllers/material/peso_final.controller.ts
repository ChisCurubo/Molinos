import { Request, Response } from 'express';
import { IPesoFinalService } from '../../ports/material/peso_final.interface';
import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';

const ok = (res: Response, data: any, status = 200) => res.status(status).json({ success: true, data });

const idParam = (v: any): number => {
    const id = Number(v);
    if (!Number.isInteger(id) || id <= 0) throw AppError.peticionInvalida('ID inválido');
    return id;
};

export class PesoFinalController {
    constructor(private service: IPesoFinalService) {}

    public listar = async (req: Request, res: Response): Promise<void> => {
        try {
            const id_viaje = req.query.id_viaje !== undefined ? idParam(req.query.id_viaje) : undefined;
            ok(res, await this.service.listar({ id_viaje }));
        } catch (e) { fail(res, e); }
    };

    public obtener = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.obtener(idParam(req.params.id))); } catch (e) { fail(res, e); }
    };

    public crear = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.crear(req.body ?? {}), 201); } catch (e) { fail(res, e); }
    };

    public actualizar = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.actualizar(idParam(req.params.id), req.body ?? {})); } catch (e) { fail(res, e); }
    };

    public eliminar = async (req: Request, res: Response): Promise<void> => {
        try { await this.service.eliminar(idParam(req.params.id)); ok(res, { eliminado: true }); } catch (e) { fail(res, e); }
    };
}
