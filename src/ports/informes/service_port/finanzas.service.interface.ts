import { RangoFechas } from '../repository_port/informes.repository.interface';

export interface IFinanzasService {
    dashboardPagos(r: RangoFechas): Promise<any>;    // tesorería: flujo de caja, cuentas por pagar/cobrar, antigüedad, acreedores, pagos operativos
    dashboardNomina(r: RangoFechas): Promise<any>;   // nómina quincenal, turnos, bonos y préstamos a empleados
}
