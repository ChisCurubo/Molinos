import { Pool } from 'mysql2/promise';
import { TipoMaterialRepository, PrecioMaterialRepository, TarifaCalculoRepository, ProveedorRepository as MaterialProveedorRepository } from '../../repositories/material/material.repository';
import { MaterialEntradaRepository } from '../../repositories/material/material.repository';
import { MinaRepository } from '../../repositories/material/mina.repository';
import { MineroRepository, ZonaRepository, TarifaZonaRepository, MinaPrecioMaterialRepository } from '../../repositories/material/mina.repository';
import { DuenoVolquetaRepository } from '../../repositories/material/volqueta.repository';
import { AguaPlantaRepository } from '../../repositories/material/agua.repository';
import { AnalisisRepository, TipoAnalisisRepository } from '../../repositories/material/analisis.repository';
import { VehiculoRepository } from '../../repositories/material/vehiculo.repository';
import { VEstadoPagoMaterialRepository, VEstadoPagoFleteRepository, VExcedenteEmpresaRepository, VExcedentePorVehiculoRepository, VAnalisisCompletoRepository, VEstadoAguaRepository } from '../../repositories/material/views/vistas.material.repository';
import { MinaService, MineroService, ZonaService, TarifaZonaService, MinaPrecioMaterialService } from '../../services/material/mina.service';
import { DuenoVolquetaService, VehiculoService } from '../../services/material/volqueta.service';
import { AguaPlantaService } from '../../services/material/agua.service';
import { AnalisisService, TipoAnalisisService } from '../../services/material/analisis.service';
import { 
    MaterialPlantaEntradaService, TipoMaterialService, PrecioMaterialService, 
    TarifaCalculoService, ProveedorService as MaterialProveedorService 
} from '../../services/material/material.service';
import { MaterialEntradaController, TipoMaterialController, PrecioMaterialController, TarifaCalculoController, ProveedorController as MaterialProveedorController } from '../../controllers/material/material.controller';
import { MinaController } from '../../controllers/material/mina.controller';
import { DuenoVolquetaController } from '../../controllers/material/volqueta.controller';
import { AguaPlantaController } from '../../controllers/material/agua.controller';
import { AnalisisController } from '../../controllers/material/analisis.controller';
import { VehiculoController } from '../../controllers/material/vehiculo.controller';
import { VistaMaterialController } from '../../controllers/material/vistas.material.controller';
import { VistaMaterialService } from '../../services/material/vistas.material.service';
import { TriggerLogicRepositoryImpl } from '../../repositories/db_triggers/trigger_logic.repository';
import { ConcentradoRepository } from '../../repositories/material/concentrado.repository';
import { ViajesRepository } from '../../repositories/material/viajes.repository';
import { ConcentradoService } from '../../services/material/concentrado.service';
import { ViajesService } from '../../services/material/viajes.service';
import { ConcentradoController } from '../../controllers/material/concentrado.controller';
import { ViajesController } from '../../controllers/material/viajes.controller';
import { InventarioRepository } from '../../repositories/material/inventario.repository';
import { InventarioService } from '../../services/material/inventario.service';
import { InventarioController } from '../../controllers/material/inventario.controller';
import { ExcedenteRepository } from '../../repositories/material/excedente.repository';
import { ExcedenteService } from '../../services/material/excedente.service';
import { ExcedenteController } from '../../controllers/material/excedente.controller';
import { TarifaProcesoRepository } from '../../repositories/material/tarifa_proceso.repository';
import { TarifaProcesoService } from '../../services/material/tarifa_proceso.service';
import { TarifaProcesoController } from '../../controllers/material/tarifa_proceso.controller';
import { ReporteRepository } from '../../repositories/material/reporte.repository';
import { ReporteService } from '../../services/material/reporte.service';
import { ReporteController } from '../../controllers/material/reporte.controller';
import { PlantillaRepository } from '../../repositories/material/plantilla.repository';
import { PlantillaService } from '../../services/material/plantilla.service';
import { PlantillaController } from '../../controllers/material/plantilla.controller';
import { PesoFinalRepository } from '../../repositories/material/peso_final.repository';
import { PesoFinalService } from '../../services/material/peso_final.service';
import { PesoFinalController } from '../../controllers/material/peso_final.controller';
import { CombustibleRepository } from '../../repositories/pagos/combustible.repository';
import { CombustibleService } from '../../services/pagos/combustible.service';

export class MaterialFactory {
    constructor(private db: Pool) {}

    // ==========================================
    private triggerLogicRepo?: TriggerLogicRepositoryImpl;
    private materialEntradaRepo?: MaterialEntradaRepository;
    private tipoMaterialRepo?: TipoMaterialRepository;
    private precioMaterialRepo?: PrecioMaterialRepository;
    private tarifaCalculoRepo?: TarifaCalculoRepository;
    private materialProveedorRepo?: MaterialProveedorRepository;
    private minaRepo?: MinaRepository;
    private mineroRepo?: MineroRepository;
    private zonaRepo?: ZonaRepository;
    private tarifaZonaRepo?: TarifaZonaRepository;
    private minaPrecioMaterialRepo?: MinaPrecioMaterialRepository;
    private duenoVolquetaRepo?: DuenoVolquetaRepository;
    private aguaPlantaRepo?: AguaPlantaRepository;
    private analisisRepo?: AnalisisRepository;
    private tipoAnalisisRepo?: TipoAnalisisRepository;
    private vehiculoRepo?: VehiculoRepository;
    private vistaMaterialService?: VistaMaterialService;
    private vistaMaterialController?: VistaMaterialController;
    private vEstadoPagoMaterialRepo?: VEstadoPagoMaterialRepository;
    private vEstadoPagoFleteRepo?: VEstadoPagoFleteRepository;
    private vExcedenteEmpresaRepo?: VExcedenteEmpresaRepository;
    private vExcedentePorVehiculoRepo?: VExcedentePorVehiculoRepository;
    private vAnalisisCompletoRepo?: VAnalisisCompletoRepository;
    private vEstadoAguaRepo?: VEstadoAguaRepository;
    private concentradoRepo?: ConcentradoRepository;
    private viajesRepo?: ViajesRepository;
    private inventarioRepo?: InventarioRepository;
    private excedenteRepo?: ExcedenteRepository;
    private tarifaProcesoRepo?: TarifaProcesoRepository;
    private plantillaRepo?: PlantillaRepository;
    private plantillaService?: PlantillaService;
    private plantillaController?: PlantillaController;
    private reporteRepo?: ReporteRepository;
    private reporteService?: ReporteService;
    private reporteController?: ReporteController;
    private pesoFinalRepo?: PesoFinalRepository;
    private pesoFinalService?: PesoFinalService;
    private pesoFinalController?: PesoFinalController;
    private combustibleRepo?: CombustibleRepository;
    private combustibleService?: CombustibleService;

    private materialPlantaEntradaService?: MaterialPlantaEntradaService;
    private tipoMaterialService?: TipoMaterialService;
    private precioMaterialService?: PrecioMaterialService;
    private tarifaCalculoService?: TarifaCalculoService;
    private materialProveedorService?: MaterialProveedorService;
    private minaService?: MinaService;
    private mineroService?: MineroService;
    private zonaService?: ZonaService;
    private tarifaZonaService?: TarifaZonaService;
    private minaPrecioMaterialService?: MinaPrecioMaterialService;
    private duenoVolquetaService?: DuenoVolquetaService;
    private vehiculoService?: VehiculoService;
    private aguaPlantaService?: AguaPlantaService;
    private analisisService?: AnalisisService;
    private tipoAnalisisService?: TipoAnalisisService;
    private concentradoService?: ConcentradoService;
    private viajesService?: ViajesService;
    private inventarioService?: InventarioService;
    private excedenteService?: ExcedenteService;
    private tarifaProcesoService?: TarifaProcesoService;

    private materialEntradaController?: MaterialEntradaController;
    private tipoMaterialController?: TipoMaterialController;
    private precioMaterialController?: PrecioMaterialController;
    private tarifaCalculoController?: TarifaCalculoController;
    private materialProveedorController?: MaterialProveedorController;
    private minaController?: MinaController;
    private duenoVolquetaController?: DuenoVolquetaController;
    private aguaPlantaController?: AguaPlantaController;
    private analisisController?: AnalisisController;
    private vehiculoController?: VehiculoController;
    private concentradoController?: ConcentradoController;
    private viajesController?: ViajesController;
    private inventarioController?: InventarioController;
    private excedenteController?: ExcedenteController;
    private tarifaProcesoController?: TarifaProcesoController;

    // Repos
    public getTriggerLogicRepo(): TriggerLogicRepositoryImpl {
        if (!this.triggerLogicRepo) this.triggerLogicRepo = new TriggerLogicRepositoryImpl(this.db);
        return this.triggerLogicRepo;
    }

    public getMaterialEntradaRepo(): MaterialEntradaRepository {
        if (!this.materialEntradaRepo) this.materialEntradaRepo = new MaterialEntradaRepository(this.db);
        return this.materialEntradaRepo;
    }
    public getTipoMaterialRepo(): TipoMaterialRepository {
        if (!this.tipoMaterialRepo) this.tipoMaterialRepo = new TipoMaterialRepository(this.db);
        return this.tipoMaterialRepo;
    }
    public getPrecioMaterialRepo(): PrecioMaterialRepository {
        if (!this.precioMaterialRepo) this.precioMaterialRepo = new PrecioMaterialRepository(this.db);
        return this.precioMaterialRepo;
    }
    public getTarifaCalculoRepo(): TarifaCalculoRepository {
        if (!this.tarifaCalculoRepo) this.tarifaCalculoRepo = new TarifaCalculoRepository(this.db);
        return this.tarifaCalculoRepo;
    }
    public getMaterialProveedorRepo(): MaterialProveedorRepository {
        if (!this.materialProveedorRepo) this.materialProveedorRepo = new MaterialProveedorRepository(this.db);
        return this.materialProveedorRepo;
    }
    public getMinaRepo(): MinaRepository {
        if (!this.minaRepo) this.minaRepo = new MinaRepository(this.db);
        return this.minaRepo;
    }
    public getMineroRepo(): MineroRepository {
        if (!this.mineroRepo) this.mineroRepo = new MineroRepository(this.db);
        return this.mineroRepo;
    }
    public getZonaRepo(): ZonaRepository {
        if (!this.zonaRepo) this.zonaRepo = new ZonaRepository(this.db);
        return this.zonaRepo;
    }
    public getTarifaZonaRepo(): TarifaZonaRepository {
        if (!this.tarifaZonaRepo) this.tarifaZonaRepo = new TarifaZonaRepository(this.db);
        return this.tarifaZonaRepo;
    }
    public getMinaPrecioMaterialRepo(): MinaPrecioMaterialRepository {
        if (!this.minaPrecioMaterialRepo) this.minaPrecioMaterialRepo = new MinaPrecioMaterialRepository(this.db);
        return this.minaPrecioMaterialRepo;
    }
    public getDuenoVolquetaRepo(): DuenoVolquetaRepository {
        if (!this.duenoVolquetaRepo) this.duenoVolquetaRepo = new DuenoVolquetaRepository(this.db);
        return this.duenoVolquetaRepo;
    }
    public getAguaPlantaRepo(): AguaPlantaRepository {
        if (!this.aguaPlantaRepo) this.aguaPlantaRepo = new AguaPlantaRepository(this.db);
        return this.aguaPlantaRepo;
    }
    public getAnalisisRepo(): AnalisisRepository {
        if (!this.analisisRepo) this.analisisRepo = new AnalisisRepository(this.db);
        return this.analisisRepo;
    }
    public getTipoAnalisisRepo(): TipoAnalisisRepository {
        if (!this.tipoAnalisisRepo) this.tipoAnalisisRepo = new TipoAnalisisRepository(this.db);
        return this.tipoAnalisisRepo;
    }
    public getVehiculoRepo(): VehiculoRepository {
        if (!this.vehiculoRepo) this.vehiculoRepo = new VehiculoRepository(this.db);
        return this.vehiculoRepo;
    }

    // View Repos
    public getVEstadoPagoMaterialRepo(): VEstadoPagoMaterialRepository {
        if (!this.vEstadoPagoMaterialRepo) this.vEstadoPagoMaterialRepo = new VEstadoPagoMaterialRepository(this.db);
        return this.vEstadoPagoMaterialRepo;
    }
    public getVEstadoPagoFleteRepo(): VEstadoPagoFleteRepository {
        if (!this.vEstadoPagoFleteRepo) this.vEstadoPagoFleteRepo = new VEstadoPagoFleteRepository(this.db);
        return this.vEstadoPagoFleteRepo;
    }
    public getVExcedenteEmpresaRepo(): VExcedenteEmpresaRepository {
        if (!this.vExcedenteEmpresaRepo) this.vExcedenteEmpresaRepo = new VExcedenteEmpresaRepository(this.db);
        return this.vExcedenteEmpresaRepo;
    }
    public getVExcedentePorVehiculoRepo(): VExcedentePorVehiculoRepository {
        if (!this.vExcedentePorVehiculoRepo) this.vExcedentePorVehiculoRepo = new VExcedentePorVehiculoRepository(this.db);
        return this.vExcedentePorVehiculoRepo;
    }
    public getVAnalisisCompletoRepo(): VAnalisisCompletoRepository {
        if (!this.vAnalisisCompletoRepo) this.vAnalisisCompletoRepo = new VAnalisisCompletoRepository(this.db);
        return this.vAnalisisCompletoRepo;
    }
    public getVEstadoAguaRepo(): VEstadoAguaRepository {
        if (!this.vEstadoAguaRepo) this.vEstadoAguaRepo = new VEstadoAguaRepository(this.db);
        return this.vEstadoAguaRepo;
    }
    public getConcentradoRepo(): ConcentradoRepository {
        if (!this.concentradoRepo) this.concentradoRepo = new ConcentradoRepository(this.db);
        return this.concentradoRepo;
    }
    public getViajesRepo(): ViajesRepository {
        if (!this.viajesRepo) this.viajesRepo = new ViajesRepository(this.db);
        return this.viajesRepo;
    }
    public getInventarioRepo(): InventarioRepository {
        if (!this.inventarioRepo) this.inventarioRepo = new InventarioRepository(this.db);
        return this.inventarioRepo;
    }
    public getExcedenteRepo(): ExcedenteRepository {
        if (!this.excedenteRepo) this.excedenteRepo = new ExcedenteRepository(this.db);
        return this.excedenteRepo;
    }
    public getTarifaProcesoRepo(): TarifaProcesoRepository {
        if (!this.tarifaProcesoRepo) this.tarifaProcesoRepo = new TarifaProcesoRepository(this.db);
        return this.tarifaProcesoRepo;
    }
    public getCombustibleRepo(): CombustibleRepository {
        if (!this.combustibleRepo) this.combustibleRepo = new CombustibleRepository(this.db);
        return this.combustibleRepo;
    }
    public getCombustibleService(): CombustibleService {
        if (!this.combustibleService) this.combustibleService = new CombustibleService(this.getCombustibleRepo());
        return this.combustibleService;
    }

    // Services
    public getMaterialPlantaEntradaService(): MaterialPlantaEntradaService {
        if (!this.materialPlantaEntradaService) this.materialPlantaEntradaService = new MaterialPlantaEntradaService(
            this.getMaterialEntradaRepo(),
            this.db,
            this.getInventarioService(),
            this.getVehiculoRepo(),
            this.getMinaRepo(),
            this.getTarifaCalculoRepo(),
            this.getAnalisisRepo(),
            this.getCombustibleService()
        );
        return this.materialPlantaEntradaService;
    }
    public getTipoMaterialService(): TipoMaterialService {
        if (!this.tipoMaterialService) this.tipoMaterialService = new TipoMaterialService(this.getTipoMaterialRepo());
        return this.tipoMaterialService;
    }
    public getPrecioMaterialService(): PrecioMaterialService {
        if (!this.precioMaterialService) this.precioMaterialService = new PrecioMaterialService(this.getPrecioMaterialRepo());
        return this.precioMaterialService;
    }
    public getTarifaCalculoService(): TarifaCalculoService {
        if (!this.tarifaCalculoService) this.tarifaCalculoService = new TarifaCalculoService(this.getTarifaCalculoRepo());
        return this.tarifaCalculoService;
    }
    public getMaterialProveedorService(): MaterialProveedorService {
        if (!this.materialProveedorService) this.materialProveedorService = new MaterialProveedorService(this.getMaterialProveedorRepo());
        return this.materialProveedorService;
    }
    public getMinaService(): MinaService {
        if (!this.minaService) this.minaService = new MinaService(this.getMinaRepo());
        return this.minaService;
    }
    public getMineroService(): MineroService {
        if (!this.mineroService) this.mineroService = new MineroService(this.getMineroRepo());
        return this.mineroService;
    }
    public getZonaService(): ZonaService {
        if (!this.zonaService) this.zonaService = new ZonaService(this.getZonaRepo());
        return this.zonaService;
    }
    public getTarifaZonaService(): TarifaZonaService {
        if (!this.tarifaZonaService) this.tarifaZonaService = new TarifaZonaService(this.getTarifaZonaRepo());
        return this.tarifaZonaService;
    }
    public getMinaPrecioMaterialService(): MinaPrecioMaterialService {
        if (!this.minaPrecioMaterialService) this.minaPrecioMaterialService = new MinaPrecioMaterialService(this.getMinaPrecioMaterialRepo());
        return this.minaPrecioMaterialService;
    }
    public getDuenoVolquetaService(): DuenoVolquetaService {
        if (!this.duenoVolquetaService) this.duenoVolquetaService = new DuenoVolquetaService(this.getDuenoVolquetaRepo());
        return this.duenoVolquetaService;
    }
    public getVehiculoService(): VehiculoService {
        if (!this.vehiculoService) this.vehiculoService = new VehiculoService(this.getVehiculoRepo());
        return this.vehiculoService;
    }
    public getAguaPlantaService(): AguaPlantaService {
        if (!this.aguaPlantaService) this.aguaPlantaService = new AguaPlantaService(this.getAguaPlantaRepo(), this.getVehiculoRepo(), this.db, this.getCombustibleService());
        return this.aguaPlantaService;
    }
    public getAnalisisService(): AnalisisService {
        if (!this.analisisService) this.analisisService = new AnalisisService(
            this.getAnalisisRepo(),
            this.getMaterialEntradaRepo(),
            this.getPrecioMaterialRepo(),
            this.getTarifaCalculoRepo(),
            this.getInventarioService(),
            this.getConcentradoRepo(),
            this.getExcedenteRepo()
        );
        return this.analisisService;
    }
    public getTipoAnalisisService(): TipoAnalisisService {
        if (!this.tipoAnalisisService) this.tipoAnalisisService = new TipoAnalisisService(this.getTipoAnalisisRepo());
        return this.tipoAnalisisService;
    }
    public getConcentradoService(): ConcentradoService {
        if (!this.concentradoService) this.concentradoService = new ConcentradoService(
            this.getConcentradoRepo(), 
            this.db, 
            this.getTriggerLogicRepo()
        );
        return this.concentradoService;
    }
    public getViajesService(): ViajesService {
        if (!this.viajesService) this.viajesService = new ViajesService(
            this.getViajesRepo(), 
            this.db, 
            this.getTriggerLogicRepo()
        );
        return this.viajesService;
    }
    public getInventarioService(): InventarioService {
        if (!this.inventarioService) this.inventarioService = new InventarioService(
            this.getInventarioRepo()
        );
        return this.inventarioService;
    }
    public getExcedenteService(): ExcedenteService {
        if (!this.excedenteService) this.excedenteService = new ExcedenteService(
            this.getExcedenteRepo(),
            this.getMaterialEntradaRepo(),
            this.db
        );
        return this.excedenteService;
    }
    public getTarifaProcesoService(): TarifaProcesoService {
        if (!this.tarifaProcesoService) this.tarifaProcesoService = new TarifaProcesoService(
            this.getTarifaProcesoRepo(),
            this.db
        );
        return this.tarifaProcesoService;
    }

    // Controllers
    public getMaterialEntradaController(): MaterialEntradaController {
        if (!this.materialEntradaController) this.materialEntradaController = new MaterialEntradaController(
            this.getMaterialPlantaEntradaService()
        );
        return this.materialEntradaController;
    }
    public getTipoMaterialController(): TipoMaterialController {
        if (!this.tipoMaterialController) this.tipoMaterialController = new TipoMaterialController(this.getTipoMaterialService());
        return this.tipoMaterialController;
    }
    public getPrecioMaterialController(): PrecioMaterialController {
        if (!this.precioMaterialController) this.precioMaterialController = new PrecioMaterialController(this.getPrecioMaterialService());
        return this.precioMaterialController;
    }
    public getTarifaCalculoController(): TarifaCalculoController {
        if (!this.tarifaCalculoController) this.tarifaCalculoController = new TarifaCalculoController(this.getTarifaCalculoService());
        return this.tarifaCalculoController;
    }
    public getMaterialProveedorController(): MaterialProveedorController {
        if (!this.materialProveedorController) this.materialProveedorController = new MaterialProveedorController(this.getMaterialProveedorService());
        return this.materialProveedorController;
    }
    public getMinaController(): MinaController {
        if (!this.minaController) this.minaController = new MinaController(
            this.getMinaService(),
            this.getMineroService(),
            this.getZonaService(),
            this.getTarifaZonaService(),
            this.getMinaPrecioMaterialService()
        );
        return this.minaController;
    }
    public getDuenoVolquetaController(): DuenoVolquetaController {
        if (!this.duenoVolquetaController) this.duenoVolquetaController = new DuenoVolquetaController(this.getDuenoVolquetaService());
        return this.duenoVolquetaController;
    }
    public getAguaPlantaController(): AguaPlantaController {
        if (!this.aguaPlantaController) this.aguaPlantaController = new AguaPlantaController(this.getAguaPlantaService());
        return this.aguaPlantaController;
    }
    public getAnalisisController(): AnalisisController {
        if (!this.analisisController) this.analisisController = new AnalisisController(
            this.getAnalisisService()
        );
        return this.analisisController;
    }
    public getVehiculoController(): VehiculoController {
        if (!this.vehiculoController) this.vehiculoController = new VehiculoController(this.getVehiculoService());
        return this.vehiculoController;
    }
    public getVistaMaterialService(): VistaMaterialService {
        if (!this.vistaMaterialService) this.vistaMaterialService = new VistaMaterialService(
            this.getVEstadoPagoMaterialRepo(),
            this.getVEstadoPagoFleteRepo(),
            this.getVExcedenteEmpresaRepo(),
            this.getVExcedentePorVehiculoRepo(),
            this.getVAnalisisCompletoRepo(),
            this.getVEstadoAguaRepo()
        );
        return this.vistaMaterialService;
    }

    public getVistaMaterialController(): VistaMaterialController {
        if (!this.vistaMaterialController) this.vistaMaterialController = new VistaMaterialController(
            this.getVistaMaterialService()
        );
        return this.vistaMaterialController;
    }
    public getConcentradoController(): ConcentradoController {
        if (!this.concentradoController) this.concentradoController = new ConcentradoController(
            this.getConcentradoService()
        );
        return this.concentradoController;
    }
    public getViajesController(): ViajesController {
        if (!this.viajesController) this.viajesController = new ViajesController(
            this.getViajesService()
        );
        return this.viajesController;
    }
    public getInventarioController(): InventarioController {
        if (!this.inventarioController) this.inventarioController = new InventarioController(
            this.getInventarioService()
        );
        return this.inventarioController;
    }
    public getExcedenteController(): ExcedenteController {
        if (!this.excedenteController) this.excedenteController = new ExcedenteController(
            this.getExcedenteService()
        );
        return this.excedenteController;
    }
    public getTarifaProcesoController(): TarifaProcesoController {
        if (!this.tarifaProcesoController) this.tarifaProcesoController = new TarifaProcesoController(
            this.getTarifaProcesoService()
        );
        return this.tarifaProcesoController;
    }
    public getReporteRepo(): ReporteRepository {
        if (!this.reporteRepo) this.reporteRepo = new ReporteRepository(this.db);
        return this.reporteRepo;
    }
    public getReporteService(): ReporteService {
        if (!this.reporteService) this.reporteService = new ReporteService(this.getReporteRepo());
        return this.reporteService;
    }
    public getReporteController(): ReporteController {
        if (!this.reporteController) this.reporteController = new ReporteController(this.getReporteService());
        return this.reporteController;
    }
    public getPesoFinalRepo(): PesoFinalRepository {
        if (!this.pesoFinalRepo) this.pesoFinalRepo = new PesoFinalRepository(this.db);
        return this.pesoFinalRepo;
    }
    public getPesoFinalService(): PesoFinalService {
        if (!this.pesoFinalService) this.pesoFinalService = new PesoFinalService(this.getPesoFinalRepo());
        return this.pesoFinalService;
    }
    public getPesoFinalController(): PesoFinalController {
        if (!this.pesoFinalController) this.pesoFinalController = new PesoFinalController(this.getPesoFinalService());
        return this.pesoFinalController;
    }
    public getPlantillaRepo(): PlantillaRepository {
        if (!this.plantillaRepo) this.plantillaRepo = new PlantillaRepository(this.db);
        return this.plantillaRepo;
    }
    public getPlantillaService(): PlantillaService {
        if (!this.plantillaService) this.plantillaService = new PlantillaService(this.getPlantillaRepo(), this.getReporteService());
        return this.plantillaService;
    }
    public getPlantillaController(): PlantillaController {
        if (!this.plantillaController) this.plantillaController = new PlantillaController(this.getPlantillaService());
        return this.plantillaController;
    }

}
