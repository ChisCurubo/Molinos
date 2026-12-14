import { Pool } from 'mysql2/promise';
import { InformesRepository } from '../../repositories/informes/informes.repository';
import { InformesService } from '../../services/informes/informes.service';
import { InformesController } from '../../controllers/informes/informes.controller';
import { AnaliticaRepository } from '../../repositories/informes/analitica.repository';
import { AnaliticaService } from '../../services/informes/analitica.service';
import { AnaliticaController } from '../../controllers/informes/analitica.controller';
import { FinanzasRepository } from '../../repositories/informes/finanzas.repository';
import { FinanzasService } from '../../services/informes/finanzas.service';
import { FinanzasController } from '../../controllers/informes/finanzas.controller';
import { GestionRepository } from '../../repositories/informes/gestion.repository';
import { GestionService } from '../../services/informes/gestion.service';
import { GestionController } from '../../controllers/informes/gestion.controller';
import { MaterialFactory } from './material.factory';

export class InformesFactory {
    // `material` se inyecta porque la analítica reutiliza el ReporteService (conciliación de viajes y detallado de lote).
    constructor(private db: Pool, private material: MaterialFactory) {}

    private informesRepo?: InformesRepository;
    private informesService?: InformesService;
    private informesController?: InformesController;
    private analiticaRepo?: AnaliticaRepository;
    private analiticaService?: AnaliticaService;
    private analiticaController?: AnaliticaController;
    private finanzasRepo?: FinanzasRepository;
    private finanzasService?: FinanzasService;
    private finanzasController?: FinanzasController;
    private gestionRepo?: GestionRepository;
    private gestionService?: GestionService;
    private gestionController?: GestionController;

    public getInformesRepo(): InformesRepository {
        if (!this.informesRepo) this.informesRepo = new InformesRepository(this.db);
        return this.informesRepo;
    }
    public getInformesService(): InformesService {
        if (!this.informesService) this.informesService = new InformesService(this.getInformesRepo());
        return this.informesService;
    }
    public getInformesController(): InformesController {
        if (!this.informesController) this.informesController = new InformesController(this.getInformesService());
        return this.informesController;
    }

    public getAnaliticaRepo(): AnaliticaRepository {
        if (!this.analiticaRepo) this.analiticaRepo = new AnaliticaRepository(this.db);
        return this.analiticaRepo;
    }
    public getAnaliticaService(): AnaliticaService {
        if (!this.analiticaService) this.analiticaService = new AnaliticaService(this.getAnaliticaRepo(), this.material.getReporteService());
        return this.analiticaService;
    }
    public getAnaliticaController(): AnaliticaController {
        if (!this.analiticaController) this.analiticaController = new AnaliticaController(this.getAnaliticaService());
        return this.analiticaController;
    }

    public getFinanzasRepo(): FinanzasRepository {
        if (!this.finanzasRepo) this.finanzasRepo = new FinanzasRepository(this.db);
        return this.finanzasRepo;
    }
    // Reutiliza el repositorio de informes para el bloque de pagos de material, flete y agua.
    public getFinanzasService(): FinanzasService {
        if (!this.finanzasService) this.finanzasService = new FinanzasService(this.getFinanzasRepo(), this.getInformesRepo());
        return this.finanzasService;
    }
    public getFinanzasController(): FinanzasController {
        if (!this.finanzasController) this.finanzasController = new FinanzasController(this.getFinanzasService());
        return this.finanzasController;
    }

    public getGestionRepo(): GestionRepository {
        if (!this.gestionRepo) this.gestionRepo = new GestionRepository(this.db);
        return this.gestionRepo;
    }
    // Reutiliza las consultas y el service de finanzas (mismas reglas de dinero real, nómina y pagos).
    public getGestionService(): GestionService {
        if (!this.gestionService) this.gestionService = new GestionService(this.getGestionRepo(), this.getFinanzasRepo(), this.getFinanzasService());
        return this.gestionService;
    }
    public getGestionController(): GestionController {
        if (!this.gestionController) this.gestionController = new GestionController(this.getGestionService());
        return this.gestionController;
    }
}
