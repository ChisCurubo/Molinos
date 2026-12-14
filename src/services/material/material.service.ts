import { Pool } from 'mysql2/promise';
import { MaterialPlantaEntradaSQL, EstadoEntrada, CreateMaterialEntradaDTO, AsignarPrecioManualDTO, ActualizarGastosOperativosDTO, EntradaMaterial } from '../../models/material/sql/material_planta_entrada.sql';
import { IInventarioService } from '../../ports/material/inventario.interface';
import { IMaterialEntradaRepository, FiltrosListarEntradas } from '../../ports/material/repository_port/material.repository.interface';
import { ITarifaCalculoRepository as ITarifaCalculoRepo } from '../../ports/material/repository_port/material.repository.interface';
import { IAnalisisRepository } from '../../ports/material/repository_port/analisis.repository.interface';
import { IVehiculoRepository } from '../../ports/material/repository_port/volqueta.repository.interface';
import { IMinaRepository } from '../../ports/material/repository_port/mina.repository.interface';
import { HttpError } from '../../helpers/http_error';
import { IMaterialEntradaService } from '../../ports/material/service_port/material.service.interface';
import { ITipoMaterialService } from '../../ports/material/service_port/material.service.interface';
import { ITipoMaterialRepository } from '../../ports/material/repository_port/material.repository.interface';
import { TipoMaterialRepository } from '../../repositories/material/material.repository';
import { TipoMaterialSQL } from '../../models/material/sql/tipo_material.sql';
import { IPrecioMaterialService } from '../../ports/material/service_port/material.service.interface';
import { IPrecioMaterialRepository } from '../../ports/material/repository_port/material.repository.interface';
import { PrecioMaterialRepository } from '../../repositories/material/material.repository';
import { PrecioMaterialSQL } from '../../models/material/sql/precio_material.sql';
import { ITarifaCalculoService } from '../../ports/material/service_port/material.service.interface';
import { ITarifaCalculoRepository } from '../../ports/material/repository_port/material.repository.interface';
import { TarifaCalculoRepository } from '../../repositories/material/material.repository';
import { TarifaCalculoSQL } from '../../models/material/sql/tarifa_calculo.sql';
import { IProveedorService } from '../../ports/material/service_port/material.service.interface';
import { IProveedorRepository } from '../../ports/material/repository_port/material.repository.interface';
import { ProveedorRepository } from '../../repositories/material/material.repository';
import { ProveedorSQL } from '../../models/pagos/sql/proveedor.sql';
import { CombustibleService } from '../../services/pagos/combustible.service';
import { AppError } from '../../errors/app-error';

// --- Original: material_planta_entrada ---
export class MaterialPlantaEntradaService implements IMaterialEntradaService {
    private repo: IMaterialEntradaRepository;
    private db: Pool;
    private inventarioService: IInventarioService;
    private vehiculoRepo: IVehiculoRepository;
    private minaRepo: IMinaRepository;
    private tarifaRepo: ITarifaCalculoRepo;
    private analisisRepo: IAnalisisRepository;
    private combustibleService: CombustibleService;

    constructor(
        repo: IMaterialEntradaRepository,
        db: Pool,
        inventarioService: IInventarioService,
        vehiculoRepo: IVehiculoRepository,
        minaRepo: IMinaRepository,
        tarifaRepo: ITarifaCalculoRepo,
        analisisRepo: IAnalisisRepository,
        combustibleService: CombustibleService
    ) {
        this.repo = repo;
        this.db = db;
        this.inventarioService = inventarioService;
        this.vehiculoRepo = vehiculoRepo;
        this.minaRepo = minaRepo;
        this.tarifaRepo = tarifaRepo;
        this.analisisRepo = analisisRepo;
        this.combustibleService = combustibleService;
    }

    async registrarLlegada(data: CreateMaterialEntradaDTO): Promise<number> {
        const conn = await this.db.getConnection();
        await conn.beginTransaction();
        try {
            // Si no viene id_vehiculo pero sí un sub-objeto nueva_volqueta, se crea el
            // vehículo primero (misma transacción) y se usa su id como id_vehiculo.
            if (!data.id_vehiculo && data.nueva_volqueta) {
                const nv = data.nueva_volqueta;
                if (!nv.placa) throw new HttpError(400, 'nueva_volqueta.placa es obligatoria');
                const idVehiculo = await this.vehiculoRepo.create({
                    id_dueno_volqueta: nv.id_dueno ?? null,
                    placa: nv.placa,
                    tipo_vehiculo: nv.tipo_vehiculo ?? null,
                    conductor: nv.conductor ?? null,
                    conductor_cc: nv.conductor_cc ?? null,
                    capacidad_ton: nv.capacidad_ton ?? null,
                    activo: 1
                }, conn);
                data.id_vehiculo = idVehiculo;
            }

            const id = await this.repo.registrarLlegada(data, conn);

            // [MIGRACIÓN TRIGGERS] Reemplaza al trigger de BD 'trg_after_insert_mpe':
            // crea el lote en Inventario_Lotes + el movimiento de Kardex, en la misma transacción.
            // Se pasa la fila cruda (columnas reales de material_planta_entrada) tal como la vería
            // el trigger en NEW: al registrar, humedad = 0 y aún no hay excedente calculado.
            const nuevoLote = {
                id,
                id_mina: data.id_mina,
                id_tipo_material: data.id_tipo_material,
                numero_volqueta: data.numero_volqueta,
                fecha_llegada: data.fecha_llegada,
                peso_llegada_planta: data.peso_llegada_planta,
                porcentaje_humedad: 0,
                excedente_calculado: null
            };
            await this.inventarioService.triggerAlCrearEntrada(nuevoLote, conn);

            // ACPM (adelanto de combustible): se registra en Combustible y se descuenta del flete.
            if (Number(data.acpm) > 0) {
                const vehiculo = data.id_vehiculo ? await this.vehiculoRepo.getById(data.id_vehiculo) : null;
                await this.combustibleService.sincronizarAcpmEntrada(id, {
                    id_dueno_volqueta: vehiculo?.dueno_id ?? null,
                    id_vehiculo: data.id_vehiculo ?? null,
                    id_gasolinera: data.id_gasolinera ?? null,
                    fecha: data.fecha_llegada,
                    acpm: Number(data.acpm),
                    comprobante_url: data.acpm_comprobante_url ?? null
                }, conn);
            }

            await conn.commit();
            return id;
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async obtenerEntrada(id: number): Promise<any> {
        const entrada = await this.repo.obtenerPorId(id);
        if (!entrada) throw new HttpError(404, 'Entrada de material no encontrada');

        // Análisis vinculados, con campos calculados que espera la vista de detalle.
        const analisisRaw = await this.analisisRepo.obtenerTodosPorEntrada(id);
        const analisis = analisisRaw.map((a: any) => ({
            ...a,
            ton_secas: a.toneladas_secas,
            au_gr_t_real: a.tenor_real
        }));

        // ACPM adelantado: Σ de las filas de Combustible atadas a esta entrada.
        // El flete NETO (lo que se le paga al dueño por esta entrada) = costo_volqueta − acpm,
        // con piso en 0 (el excedente de ACPM se arrastra al siguiente viaje del dueño, ver
        // GET /pagos/combustible/dueno/:id/neto-flete).
        const acpm_adelantado = await this.combustibleService.sumaAcpmEntrada(id);
        const flete_bruto = Number(entrada.costo_volqueta ?? 0);
        const flete_neto = Math.max(0, flete_bruto - acpm_adelantado);

        // Bloque "detalle" mapeado sobre columnas reales de la BD.
        const detalle = {
            peso_humedo: entrada.peso_llegada_planta,
            humedad_pct: entrada.porcentaje_humedad,
            ton_secas: entrada.total_material_seco,
            tenor_au: entrada.tenor,
            flete: entrada.costo_volqueta,
            acpm_adelantado,
            flete_neto,
            // Gastos operativos: total + desglose (para el panel editable del front).
            gastos_operativos: entrada.total_costos_operativos,
            costo_cargue: entrada.costo_cargue,
            costo_bascula: entrada.costo_bascula,
            costo_maquila: entrada.costo_maquila,
            costo_adicional: entrada.costo_adicional,
            costo_volqueta: entrada.costo_volqueta,
            valor_material: entrada.precio_total,
            excedente: entrada.excedente_calculado,
            total_material: entrada.total_material,
            estado_pago: entrada.estado_pago_flete
        };

        return { ...entrada, analisis, detalle };
    }

    async estadisticas(): Promise<any> {
        return this.repo.estadisticas();
    }

    async actualizarEntrada(id: number, data: CreateMaterialEntradaDTO): Promise<any> {
        const conn = await this.db.getConnection();
        await conn.beginTransaction();
        try {
            const entrada = await this.repo.obtenerPorId(id, conn);
            if (!entrada) throw new HttpError(404, 'Entrada no encontrada');

            await this.repo.actualizarBase(id, data, conn);

            // Recalcular flete (costo_volqueta) si cambió el peso o la mina (zona).
            const idMina = data.id_mina ?? entrada.mina_id;
            const zonaId = await this.minaRepo.obtenerZonaDeMina(idMina, conn);
            const tarifa = await this.tarifaRepo.obtenerTarifaZonaOCalculo(zonaId, conn);
            const peso = data.peso_llegada_planta ?? entrada.peso_llegada_planta;
            const costo_volqueta = Number(peso) * Number(tarifa);

            // No se tocan tenor/humedad/precio (los define el flujo de análisis).
            const costo_cargue = Number(entrada.costo_cargue || 0);
            const costo_bascula = Number(entrada.costo_bascula || 0);
            const costo_maquila = Number(entrada.costo_maquila || 0);
            const costo_adicional = Number(entrada.costo_adicional || 0);
            const excedente_calculado = Number(entrada.excedente_calculado || 0);
            const total_costos_operativos = costo_cargue + costo_bascula + costo_maquila + costo_adicional + costo_volqueta;
            const total_material = Number(entrada.precio_total || 0) + total_costos_operativos + excedente_calculado;

            await this.repo.actualizarCostos(id, {
                excedente_calculado,
                costo_cargue,
                costo_bascula,
                costo_maquila,
                costo_adicional,
                costo_volqueta,
                total_costos_operativos,
                total_material
            }, conn);

            // Sincronizar el ACPM si vino en el payload (0/omitido explícito ⇒ se borra la fila).
            if (data.acpm !== undefined) {
                const idVehiculo = data.id_vehiculo ?? entrada.vehiculo_id ?? undefined;
                const vehiculo = idVehiculo ? await this.vehiculoRepo.getById(idVehiculo) : null;
                await this.combustibleService.sincronizarAcpmEntrada(id, {
                    id_dueno_volqueta: vehiculo?.dueno_id ?? entrada.dueno_id ?? null,
                    id_vehiculo: idVehiculo ?? null,
                    id_gasolinera: data.id_gasolinera ?? null,
                    fecha: (data.fecha_llegada ?? entrada.fecha_llegada) as any,
                    acpm: Number(data.acpm),
                    comprobante_url: data.acpm_comprobante_url ?? undefined
                }, conn);
            }

            await conn.commit();
            return await this.repo.obtenerPorId(id);
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    // FASE 3 — Asignar precio manual. El operador digita EXACTAMENTE uno de los dos
    // precios (por_gramo o por_tonelada); el otro se guarda NULL. Se recalculan
    // precio_total, total_costos_operativos y total_material.
    async asignarPrecio(id: number, data: AsignarPrecioManualDTO): Promise<EntradaMaterial> {
        // Presencia: exactamente uno de los dos campos (no ambos, no ninguno).
        const tieneGramo = data.precio_por_gramo !== undefined && data.precio_por_gramo !== null;
        const tieneTonelada = data.precio_por_tonelada !== undefined && data.precio_por_tonelada !== null;
        if (tieneGramo === tieneTonelada) {
            throw new HttpError(400, 'Envía exactamente uno: precio_por_gramo o precio_por_tonelada (no ambos, no ninguno).', 'PRECIO_INVALIDO');
        }

        const precio = Number(tieneGramo ? data.precio_por_gramo : data.precio_por_tonelada);
        if (!Number.isFinite(precio) || precio <= 0) {
            throw new HttpError(400, 'El precio debe ser un número mayor que 0.', 'PRECIO_NO_POSITIVO');
        }

        const conn = await this.db.getConnection();
        await conn.beginTransaction();
        try {
            const entrada = await this.repo.obtenerPorId(id, conn);
            if (!entrada) throw new HttpError(404, 'Entrada de material no encontrada');
            if (entrada.estado === EstadoEntrada.CANCELADA) {
                throw new HttpError(409, 'No se puede asignar precio a una entrada cancelada.', 'ENTRADA_CANCELADA');
            }

            // Fase 2 (análisis) debe estar completa: hay peso seco y gramos de Au.
            const totalMaterialSeco = Number(entrada.total_material_seco ?? 0);
            const totalGramos = Number(entrada.total_gramos ?? 0);
            if (totalMaterialSeco <= 0 || totalGramos <= 0) {
                throw new HttpError(409, 'La entrada no tiene el análisis completo (total_material_seco y total_gramos deben ser > 0).', 'ANALISIS_INCOMPLETO');
            }

            // Cálculo del valor a pagar al minero según el método digitado.
            const precioPorGramo = tieneGramo ? precio : null;
            const precioPorTonelada = tieneTonelada ? precio : null;
            const precioTotal = tieneGramo
                ? totalGramos * precio
                : totalMaterialSeco * precio;

            // Recalcular costos operativos y total del material (no se tocan los costos base).
            const totalCostosOperativos =
                Number(entrada.costo_cargue ?? 0) +
                Number(entrada.costo_bascula ?? 0) +
                Number(entrada.costo_maquila ?? 0) +
                Number(entrada.costo_adicional ?? 0) +
                Number(entrada.costo_volqueta ?? 0);
            const totalMaterial = precioTotal + totalCostosOperativos;

            await this.repo.asignarPrecioManual(id, {
                precio_por_gramo: precioPorGramo,
                precio_por_tonelada: precioPorTonelada,
                precio_total: precioTotal,
                total_costos_operativos: totalCostosOperativos,
                total_material: totalMaterial
            }, conn);

            await conn.commit();

            const actualizada = await this.repo.obtenerPorId(id);
            return actualizada!;
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    // Lectura de los gastos operativos (para precargar el panel del formulario).
    async obtenerGastosOperativos(id: number): Promise<any> {
        const entrada = await this.repo.obtenerPorId(id);
        if (!entrada) throw new HttpError(404, 'Entrada de material no encontrada');
        return {
            id: entrada.id,
            costo_cargue: Number(entrada.costo_cargue ?? 0),
            costo_bascula: Number(entrada.costo_bascula ?? 0),
            costo_maquila: Number(entrada.costo_maquila ?? 0),
            costo_adicional: Number(entrada.costo_adicional ?? 0),
            costo_volqueta: Number(entrada.costo_volqueta ?? 0),
            total_costos_operativos: Number(entrada.total_costos_operativos ?? 0),
            precio_total: Number(entrada.precio_total ?? 0),
            total_material: Number(entrada.total_material ?? 0)
        };
    }

    // Actualiza los gastos operativos (los que se envíen; el resto conserva su valor)
    // y recalcula total_costos_operativos y total_material = precio_total + total_costos_operativos.
    async actualizarGastosOperativos(id: number, data: ActualizarGastosOperativosDTO): Promise<EntradaMaterial> {
        const campos: (keyof ActualizarGastosOperativosDTO)[] = ['costo_cargue', 'costo_bascula', 'costo_maquila', 'costo_adicional', 'costo_volqueta'];
        for (const c of campos) {
            if (data[c] !== undefined) {
                const v = Number(data[c]);
                if (!Number.isFinite(v) || v < 0) {
                    throw new HttpError(400, `${c} debe ser un número mayor o igual a 0.`, 'GASTO_INVALIDO');
                }
            }
        }

        const conn = await this.db.getConnection();
        await conn.beginTransaction();
        try {
            const entrada = await this.repo.obtenerPorId(id, conn);
            if (!entrada) throw new HttpError(404, 'Entrada de material no encontrada');
            if (entrada.estado === EstadoEntrada.CANCELADA) {
                throw new HttpError(409, 'No se pueden editar los gastos de una entrada cancelada.', 'ENTRADA_CANCELADA');
            }

            const resolver = (nuevo: number | undefined, actual: any) =>
                nuevo !== undefined ? Number(nuevo) : Number(actual ?? 0);

            const costo_cargue = resolver(data.costo_cargue, entrada.costo_cargue);
            const costo_bascula = resolver(data.costo_bascula, entrada.costo_bascula);
            const costo_maquila = resolver(data.costo_maquila, entrada.costo_maquila);
            const costo_adicional = resolver(data.costo_adicional, entrada.costo_adicional);
            const costo_volqueta = resolver(data.costo_volqueta, entrada.costo_volqueta);

            const total_costos_operativos = costo_cargue + costo_bascula + costo_maquila + costo_adicional + costo_volqueta;
            const total_material = Number(entrada.precio_total ?? 0) + total_costos_operativos;

            await this.repo.actualizarGastosOperativos(id, {
                costo_cargue,
                costo_bascula,
                costo_maquila,
                costo_adicional,
                costo_volqueta,
                total_costos_operativos,
                total_material
            }, conn);

            await conn.commit();
            const actualizada = await this.repo.obtenerPorId(id);
            return actualizada!;
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async eliminarEntrada(id: number): Promise<void> {
        const conn = await this.db.getConnection();
        await conn.beginTransaction();
        try {
            const entrada = await this.repo.obtenerPorId(id, conn);
            if (!entrada) throw new HttpError(404, 'Entrada no encontrada');

            // Ya despachada o pagada: no se borra, se cancela.
            if (entrada.estado === EstadoEntrada.INCLUIDA_VIAJE || entrada.estado === EstadoEntrada.PAGADA) {
                throw new HttpError(409, `No se puede eliminar: la entrada está en estado '${entrada.estado}'. Usa Cancelar.`, 'ENTRADA_NO_ELIMINABLE');
            }

            // Con análisis registrado: no se borra, se cancela (conserva trazabilidad).
            const nAnalisis = await this.repo.contarAnalisis(id, conn);
            if (nAnalisis > 0) {
                throw new HttpError(409, 'No se puede eliminar: la entrada tiene análisis asociados. Usa Cancelar.', 'ENTRADA_CON_ANALISIS');
            }

            // Si algún lote ya tuvo salidas (proceso/viaje), tampoco se borra.
            const nSalidas = await this.repo.contarSalidasInventario(id, conn);
            if (nSalidas > 0) {
                throw new HttpError(409, 'No se puede eliminar: el material ya tuvo movimientos de salida. Usa Cancelar.', 'ENTRADA_CON_SALIDAS');
            }

            // Caso "me equivoqué": borra el ACPM (Combustible), el inventario que creó el
            // trigger y luego la entrada.
            await this.combustibleService.eliminarAcpmEntrada(id, conn);
            await this.repo.eliminarInventarioDeEntrada(id, conn);
            await this.repo.eliminar(id, conn);

            await conn.commit();
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async listarEntradas(filtros: FiltrosListarEntradas): Promise<{ filas: any[]; total: number }> {
        return await this.repo.listar(filtros);
    }

    async listarPendientesLaboratorio(): Promise<any[]> {
        return await this.repo.listarPendientesAnalisis();
    }

    async vincularAnalisis(analisisData: any): Promise<void> {
        throw AppError.http(500, "vincularAnalisis was moved to AnalisisService.vincularAnalisisAEntrada");
    }

    async listarPorMinero(idMinero: number): Promise<any[]> {
        return await this.repo.listarPorMinero(idMinero);
    }

    async listarPorMina(idMina: number): Promise<any[]> {
        return await this.repo.listarPorMina(idMina);
    }

    async listarPorVehiculo(idVehiculo: number): Promise<any[]> {
        return await this.repo.listarPorVehiculo(idVehiculo);
    }

    async listarPorDueno(idDueno: number): Promise<any[]> {
        return await this.repo.listarPorDueno(idDueno);
    }

    async listarPorFecha(fecha: string): Promise<any[]> {
        return await this.repo.listarPorFecha(fecha);
    }

    async actualizarEstado(id: number, estado: string): Promise<void> {
        return await this.repo.actualizarEstado(id, estado as EstadoEntrada);
    }

    async cancelar(id: number, motivo: string): Promise<void> {
        return await this.repo.cancelar(id, motivo);
    }
}

// --- Original: tipo_material ---
export class TipoMaterialService implements ITipoMaterialService {
    private repository: ITipoMaterialRepository;

    constructor(repository: ITipoMaterialRepository) {
        this.repository = repository;
    }

    async create(data: any): Promise<TipoMaterialSQL> {
        const id = await this.repository.create(data);
        const entity = await this.repository.getById(id);
        return entity!;
    }

    async getById(id: number): Promise<TipoMaterialSQL | null> {
        return this.repository.getById(id);
    }

    async update(id: number, data: any): Promise<TipoMaterialSQL | null> {
        await this.repository.update(id, data);
        return this.repository.getById(id);
    }

    async delete(id: number): Promise<boolean> {
        return this.repository.delete(id);
    }

    async list(): Promise<TipoMaterialSQL[]> {
        return this.repository.list();
    }
}

// --- Original: precio_material ---
export class PrecioMaterialService implements IPrecioMaterialService {
    private repository: IPrecioMaterialRepository;

    constructor(repository: IPrecioMaterialRepository) {
        this.repository = repository;
    }

    async create(data: any): Promise<PrecioMaterialSQL> {
        const id = await this.repository.create(data);
        const entity = await this.repository.getById(id);
        return entity!;
    }

    async getById(id: number): Promise<PrecioMaterialSQL | null> {
        return this.repository.getById(id);
    }

    async update(id: number, data: any): Promise<PrecioMaterialSQL | null> {
        await this.repository.update(id, data);
        return this.repository.getById(id);
    }

    async delete(id: number): Promise<boolean> {
        return this.repository.delete(id);
    }

    async list(): Promise<PrecioMaterialSQL[]> {
        return this.repository.list();
    }

    async buscarPrecio(idMinero: number | null, idZona: number | null, metodo: string, tenorFalso: number, fechaEntrada: string | Date, conn?: any): Promise<any | null> {
        return this.repository.buscarPrecioAplicable(idMinero, idZona, metodo, tenorFalso, fechaEntrada as string, conn);
    }

    async buscarTarifaZona(idZona: number | null, conn?: any): Promise<number> {
        throw AppError.http(500, "buscarTarifaZona is handled by TarifaCalculoService");
    }

    async insertarLote(data: any): Promise<void> {
        const { id_minero, id_zona, metodo, fecha_inicio, fecha_fin, intervalos } = data;
        if (!intervalos || !Array.isArray(intervalos) || intervalos.length === 0) {
            throw AppError.validacion("El arreglo de intervalos es inválido o está vacío");
        }

        const metodoFinal = metodo || 'por_gramo';
        const precios: Omit<PrecioMaterialSQL, 'id'>[] = intervalos.map((int: any) => ({
            id_minero: id_minero || null,
            id_zona: id_zona || null,
            metodo: metodoFinal,
            precio_por_gramo: int.precio_por_gramo || 0,
            precio_por_tonelada: int.precio_por_tonelada || 0,
            intervalo_tenor_min: int.min,
            intervalo_tenor_max: int.max,
            fecha_inicio: fecha_inicio ? new Date(fecha_inicio) : new Date(),
            fecha_fin: (fecha_fin ? new Date(fecha_fin) : null) as any,
            activo: true,
            created_at: new Date()
        }));

        // Versionado: desactiva los precios vigentes del mismo alcance (minero / zona / general)
        // e inserta el nuevo lote como activo, todo en una transacción.
        await this.repository.reemplazarLoteVigente(id_minero || null, id_zona || null, metodoFinal, precios);
    }

    async reemplazarIntervalo(id: number, data: any): Promise<number> {
        return this.repository.reemplazarIntervalo(id, data);
    }

    async listarPrecios(filtros: { id_minero?: number | null; id_zona?: number | null; alcance?: string; activo?: boolean } = {}): Promise<any[]> {
        return this.repository.listar(filtros);
    }
}

// --- Original: tarifa_calculo ---
export class TarifaCalculoService implements ITarifaCalculoService {
    private repository: ITarifaCalculoRepository;

    constructor(repository: ITarifaCalculoRepository) {
        this.repository = repository;
    }

    // Las tarifas se referencian por `codigo` desde el código (p. ej. 'flete_ton_seca'): el código no se cambia ni se borra.
    private validarValor(v: any): number {
        const n = Number(v);
        if (v === undefined || v === null || v === '' || !Number.isFinite(n) || n < 0) throw AppError.validacion('valor debe ser un número mayor o igual a 0');
        return n;
    }

    async create(data: any): Promise<TarifaCalculoSQL> {
        const codigo = String(data?.codigo ?? '').trim();
        if (!/^[a-z0-9_]{3,50}$/.test(codigo)) throw AppError.validacion('codigo debe ser minúsculas, números o guion bajo (3 a 50 caracteres)');
        if ((await this.repository.list()).some(t => t.codigo === codigo)) throw AppError.http(409, `Ya existe una tarifa con el código "${codigo}"`);
        const nueva: any = { codigo, valor: this.validarValor(data.valor) };
        if (data.descripcion !== undefined) nueva.descripcion = String(data.descripcion).slice(0, 150);
        if (data.vigente_desde !== undefined) nueva.vigente_desde = data.vigente_desde;
        const id = await this.repository.create(nueva);
        return (await this.repository.getById(id))!;
    }

    async getById(id: number): Promise<TarifaCalculoSQL | null> {
        return this.repository.getById(id);
    }

    async update(id: number, data: any): Promise<TarifaCalculoSQL | null> {
        if (!(await this.repository.getById(id))) throw AppError.http(404, 'Tarifa no encontrada');
        const cambios: any = {};
        if (data?.valor !== undefined) cambios.valor = this.validarValor(data.valor);
        if (data?.descripcion !== undefined) cambios.descripcion = String(data.descripcion).slice(0, 150);
        if (data?.vigente_desde !== undefined) cambios.vigente_desde = data.vigente_desde;
        if (!Object.keys(cambios).length) throw AppError.validacion('Nada que actualizar (valor, descripcion o vigente_desde)');
        await this.repository.update(id, cambios);
        return this.repository.getById(id);
    }

    async delete(_id: number): Promise<boolean> {
        throw AppError.http(405, 'Las tarifas de cálculo no se eliminan: el sistema las referencia por código');
    }

    async list(): Promise<TarifaCalculoSQL[]> {
        return this.repository.list();
    }
}

// --- Original: proveedor ---
export class ProveedorService implements IProveedorService {
    private repository: IProveedorRepository;

    constructor(repository: IProveedorRepository) {
        this.repository = repository;
    }

    async create(data: any): Promise<ProveedorSQL> {
        const id = await this.repository.create(data);
        const entity = await this.repository.getById(id);
        return entity!;
    }

    async getById(id: number): Promise<ProveedorSQL | null> {
        return this.repository.getById(id);
    }

    async update(id: number, data: any): Promise<ProveedorSQL | null> {
        await this.repository.update(id, data);
        return this.repository.getById(id);
    }

    async delete(id: number): Promise<boolean> {
        return this.repository.delete(id);
    }

    async list(): Promise<ProveedorSQL[]> {
        return this.repository.list();
    }
}