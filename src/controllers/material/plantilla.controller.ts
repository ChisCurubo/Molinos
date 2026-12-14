import { Request, Response } from 'express';
import { ArchivoExcel, IPlantillaService } from '../../ports/material/plantilla.interface';
import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';
import { filtrosReporte } from './reporte.controller';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

// EXCEPCIÓN a { success, data }: estas rutas responden el ARCHIVO (binario). Solo los ERRORES siguen el
// estándar { success:false, error, code, status, requestId }, y salen como JSON antes de enviar el archivo.
async function enviar(res: Response, archivo: ArchivoExcel): Promise<void> {
    res.setHeader('Content-Type', XLSX);
    res.attachment(archivo.nombre);           // Content-Disposition con filename ASCII + filename* UTF-8
    res.setHeader('Cache-Control', 'no-store');
    try {
        await archivo.escribir(res);
        res.end();
    } catch (e) {
        // Ya se enviaron cabeceras: no se puede mandar JSON; se corta la conexión (el navegador marca descarga fallida).
        console.error('[xlsx] fallo al escribir el archivo', (e as any)?.message);
        res.destroy(e as Error);
    }
}

export class PlantillaController {
    constructor(private service: IPlantillaService) {}

    // GET /material/plantillas/costeo-anual?anio=2026&viajes=despachados|todos
    public costeoAnual = async (req: Request, res: Response): Promise<void> => {
        try {
            const anio = req.query.anio === undefined || req.query.anio === '' ? new Date().getFullYear() : Number(req.query.anio);
            if (!Number.isInteger(anio)) throw AppError.peticionInvalida('anio debe ser un número entero');
            const viajes = req.query.viajes as any;
            const archivo = await this.service.costeoAnual({ anio, viajes: viajes || undefined });
            await enviar(res, archivo);
        } catch (e) { fail(res, e); }
    };

    // GET /material/reportes/viajes/excel?ids=1,2,3 | desde&hasta [&id_minero][&maquila]
    public reporteViajes = async (req: Request, res: Response): Promise<void> => {
        try {
            const archivo = await this.service.reporteViajesExcel(filtrosReporte(req.query));
            await enviar(res, archivo);
        } catch (e) { fail(res, e); }
    };
}
