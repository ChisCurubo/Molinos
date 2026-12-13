import { RangoFechas } from '../repository_port/informes.repository.interface';

export interface Alerta {
    nivel: 'info' | 'aviso' | 'critico';
    codigo: string;
    mensaje: string;
    cantidad: number;
}

export interface IInformesService {
    // Los dos reciben el rango ya validado (el controller lo arma con rangoPorDefecto).
    dashboardMaterial(r: RangoFechas): Promise<any>;
    dashboardProcesamiento(r: RangoFechas): Promise<any>;
}
