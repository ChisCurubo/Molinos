import { Writable } from 'stream';
import { ArchivoExcel, IPlantillaRepository, IPlantillaService, OpcionesCosteoAnual } from '../../ports/material/plantilla.interface';
import { FiltrosReporte, IReporteService } from '../../ports/material/reporte.interface';
import { construirCosteoAnual } from '../../helpers/excel/costeo_anual.xlsx';
import { construirReporteViaje, nombreArchivoReporte } from '../../helpers/excel/reporte_viaje.xlsx';
import { AppError } from '../../errors/app-error';

// Genera los .xlsx de las Plantillas. Toda la consulta ocurre ANTES de devolver el archivo:
// así un error (validación, BD) sale con el cuerpo estándar y no con un archivo a medias.
export class PlantillaService implements IPlantillaService {
    constructor(private repo: IPlantillaRepository, private reportes: IReporteService) {}

    async costeoAnual(op: OpcionesCosteoAnual): Promise<ArchivoExcel> {
        const anio = Number(op.anio);
        if (!Number.isInteger(anio) || anio < 2000 || anio > 2100) throw AppError.validacion('anio debe ser un año entre 2000 y 2100');
        const modo = op.viajes ?? 'despachados';
        if (modo !== 'despachados' && modo !== 'todos') throw AppError.validacion("viajes debe ser 'despachados' o 'todos'");

        // 3 consultas en paralelo (volquetas con su viaje, inventario crudo, inventario concentrado).
        const [volquetas, crudo, concentrado] = await Promise.all([
            this.repo.obtenerVolquetasCosteo(anio, modo === 'despachados'),
            this.repo.obtenerInventarioCrudo(),
            this.repo.obtenerInventarioConcentrado(),
        ]);
        const libro = construirCosteoAnual(anio, volquetas, crudo, concentrado);
        return {
            nombre: `RESUMEN DE MATERIALES PARA COSTEO ${anio}.xlsx`,
            escribir: async (salida: Writable) => { await libro.xlsx.write(salida); },
        };
    }

    async reporteViajesExcel(filtros: FiltrosReporte): Promise<ArchivoExcel> {
        // El MISMO servicio que GET /reportes/viajes?detallado=1 (mismas validaciones y números).
        const datos = await this.reportes.reporteViajes({ ...filtros, detallado: true });
        const libro = construirReporteViaje(datos);
        return {
            nombre: nombreArchivoReporte(datos),
            escribir: async (salida: Writable) => { await libro.xlsx.write(salida); },
        };
    }
}
