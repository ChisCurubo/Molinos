import { ITipoAnalisisService } from '../../ports/material/service_port/analisis.service.interface';
import { ITipoAnalisisRepository } from '../../ports/material/repository_port/analisis.repository.interface';
import { TipoAnalisisRepository } from '../../repositories/material/analisis.repository';
import { TipoAnalisisSQL } from '../../models/material/sql/tipo_analisis.sql';

// --- Original: tipo_analisis ---
export class TipoAnalisisService implements ITipoAnalisisService {
    private repository: ITipoAnalisisRepository;

    constructor(repository: ITipoAnalisisRepository) {
        this.repository = repository;
    }

    async create(data: any): Promise<TipoAnalisisSQL> {
        const id = await this.repository.create(data);
        const entity = await this.repository.getById(id);
        return entity!;
    }

    async getById(id: number): Promise<TipoAnalisisSQL | null> {
        return this.repository.getById(id);
    }

    async update(id: number, data: any): Promise<TipoAnalisisSQL | null> {
        await this.repository.update(id, data);
        return this.repository.getById(id);
    }

    async delete(id: number): Promise<boolean> {
        return this.repository.delete(id);
    }

    async list(): Promise<TipoAnalisisSQL[]> {
        return this.repository.list();
    }
}

import { IAnalisisService } from '../../ports/material/service_port/analisis.service.interface';
import { CreateAnalisisDTO } from '../../models/material/sql/analisis.sql';
import { EstadoEntrada } from '../../models/material/sql/material_planta_entrada.sql';
import { HttpError } from '../../helpers/http_error';
import Database from '../../config/database.config';
import { IInventarioService } from '../../ports/material/inventario.interface';
import { IAnalisisRepository } from '../../ports/material/repository_port/analisis.repository.interface';
import { Analisis, EstadoPagoAnalisis } from '../../models/material/sql/analisis.sql';
import { IPrecioMaterialRepository, ITarifaCalculoRepository } from '../../ports/material/repository_port/material.repository.interface';
import { IMaterialEntradaRepository } from '../../ports/material/repository_port/material.repository.interface';
import { IConcentradoRepository } from '../../ports/material/concentrado.interface';
import { IExcedenteRepository } from '../../ports/material/excedente.interface';
import { PoolConnection } from 'mysql2/promise';
import { AppError } from '../../errors/app-error';

export class AnalisisService implements IAnalisisService {
    private analisisRepo: IAnalisisRepository;
    private materialRepo: IMaterialEntradaRepository;
    private precioRepo: IPrecioMaterialRepository;
    private tarifaRepo: ITarifaCalculoRepository;
    private inventarioService: IInventarioService;
    private concentradoRepo: IConcentradoRepository;
    private excedenteRepo: IExcedenteRepository;

    // Excedente = ton_seco × tarifa, solo si el tenor real alcanza este umbral (gr Au/ton).
    private readonly TARIFA_EXCEDENTE_POR_TON = 100000;
    private readonly TENOR_MINIMO_EXCEDENTE = 4;

    constructor(
        analisisRepo: IAnalisisRepository,
        materialRepo: IMaterialEntradaRepository,
        precioRepo: IPrecioMaterialRepository,
        tarifaRepo: ITarifaCalculoRepository,
        inventarioService: IInventarioService,
        concentradoRepo: IConcentradoRepository,
        excedenteRepo: IExcedenteRepository
    ) {
        this.analisisRepo = analisisRepo;
        this.materialRepo = materialRepo;
        this.precioRepo = precioRepo;
        this.tarifaRepo = tarifaRepo;
        this.inventarioService = inventarioService;
        this.concentradoRepo = concentradoRepo;
        this.excedenteRepo = excedenteRepo;
    }

    // Excedente estimado de la entrada: solo si el tenor real >= umbral (por defecto 4 gr Au/ton).
    // La tarifa por tonelada seca es configurable (default 100000).
    private calcularExcedente(tenorReal: number, totalMaterialSeco: number, tarifaPorTon?: number): number {
        if (!(tenorReal >= this.TENOR_MINIMO_EXCEDENTE)) return 0;
        const tarifa = (tarifaPorTon !== undefined && tarifaPorTon !== null && Number(tarifaPorTon) > 0)
            ? Number(tarifaPorTon)
            : this.TARIFA_EXCEDENTE_POR_TON;
        return totalMaterialSeco * tarifa;
    }

    // Sincroniza el excedente en la tabla Excedente, en la misma transacción del análisis.
    // valor > 0 → upsert (inserta o actualiza). valor = 0 → elimina la fila si existía
    // (no se deja excedente en 0). Nunca toca un excedente ya distribuido (monto_distribuido > 0).
    // La columna material_planta_entrada.excedente_calculado ya quedó en 0 aparte (entra a total_material).
    private async sincronizarExcedente(idEntrada: number, valor: number, conn: PoolConnection): Promise<void> {
        const existente = await this.excedenteRepo.obtenerPorEntrada(idEntrada, conn);
        if (existente && Number(existente.monto_distribuido) > 0) return; // ya distribuido: no se toca

        if (valor > 0) {
            if (existente) {
                await this.excedenteRepo.actualizar(existente.id, { valor_excedente: valor }, conn);
            } else {
                await this.excedenteRepo.insertar(idEntrada, {
                    valor_excedente: valor,
                    concepto: `Auto — análisis MPE #${idEntrada}`
                }, conn);
            }
        } else if (existente) {
            await this.excedenteRepo.eliminar(existente.id, conn);
        }
    }

    async vincularAnalisisAEntrada(data: CreateAnalisisDTO): Promise<void> {
        const pool = Database.getInstance();
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const porcentaje_decimal = data.porcentaje_humedad > 1 ? data.porcentaje_humedad / 100 : data.porcentaje_humedad;
            data.porcentaje_humedad = porcentaje_decimal;

            if (data.id_tipo_analisis === 1) {
                // TIPO 1: CRUDO
                if (!data.id_entrada) throw AppError.validacion("id_entrada es requerido para análisis tipo 1");
                const entrada = await this.materialRepo.obtenerPorId(data.id_entrada, conn);
                if (!entrada) throw AppError.noEncontrado("Entrada no encontrada");

                // Si no viene numero_analisis, se autogenera como "AN-{mina}-{numero_volqueta}".
                if (!data.numero_analisis) {
                    const minaSlug = (entrada.mina ?? 'SINMINA').toString().trim().toUpperCase();
                    data.numero_analisis = `AN-${minaSlug}-${entrada.numero_volqueta}`;
                }

                data.id_tipo_material = entrada.id_tipo_material;

                // Si no se envían toneladas, se usa el peso de llegada de la entrada como base.
                const toneladas_brutas = (data.toneladas === undefined || data.toneladas === null)
                    ? Number(entrada.peso_llegada_planta)
                    : Number(data.toneladas);
                const toneladas_humedas = toneladas_brutas * porcentaje_decimal;
                const toneladas_secas = toneladas_brutas - toneladas_humedas;

                // Persistimos la tonelada bruta base (columna `ton`) para poder recalcular en ediciones.
                data.toneladas = toneladas_brutas;
                data.toneladas_humedas = toneladas_humedas;
                data.toneladas_secas = toneladas_secas;
                // au_concentrado es el TOTAL de gramos; el tenor (gr/ton) = total / material seco.
                data.au_gr_x_ton = toneladas_secas > 0 ? data.au_concentrado / toneladas_secas : 0;
                data.ag_gr_x_ton = toneladas_secas > 0 ? data.ag_concentrado / toneladas_secas : 0;

                await this.analisisRepo.insertar(data, conn);
                
                const gramos_humedad = toneladas_humedas;
                const total_material_seco = toneladas_secas;
                const tenor = data.au_falso || 0;
                const total_gramos_pago = total_material_seco * tenor;

                // El precio ya NO se calcula aquí ni se consulta Precio_Material (columna id_precio
                // y tabla eliminadas). Se asigna manualmente en la Fase 3:
                // PATCH /material/entradas/:id/precio. Aquí los campos de precio quedan en cero.
                const precio_por_gramo = 0;
                const precio_por_tonelada = 0;
                const precio_total = 0;

                // Excedente: solo si el tenor real (au_gr_x_ton) supera el umbral; tarifa configurable.
                const tenor_real = data.au_gr_x_ton || 0;
                const excedente_calculado = this.calcularExcedente(tenor_real, total_material_seco, data.tarifa_excedente_por_ton);
                const costo_cargue = 300000;
                const costo_bascula = 0;
                const costo_maquila = 0;
                const costo_adicional = 0;
                const tarifaVolqueta = await this.tarifaRepo.obtenerTarifaZonaOCalculo(entrada.zona_id, conn);
                const costo_volqueta = entrada.peso_llegada_planta * tarifaVolqueta;

                const total_costos_operativos = costo_cargue + costo_bascula + costo_maquila + costo_adicional + costo_volqueta;
                const total_material = precio_total + total_costos_operativos + excedente_calculado;

                const datosActualizados = {
                    porcentaje_humedad: data.porcentaje_humedad,
                    gramos_humedad,
                    total_material_seco,
                    tenor,
                    total_gramos: total_gramos_pago,
                    precio_por_gramo,
                    precio_por_tonelada,
                    precio_total,
                    excedente_calculado,
                    costo_cargue,
                    costo_bascula,
                    costo_maquila,
                    costo_adicional,
                    costo_volqueta,
                    total_costos_operativos,
                    total_material
                };

                await this.materialRepo.actualizarCompleto(data.id_entrada, datosActualizados as any, conn);
                await this.materialRepo.actualizarEstado(data.id_entrada, 'en_proceso' as any, conn);

                // [MIGRACIÓN TRIGGERS] Reemplaza a 'trg_after_update_mpe': el análisis hace que
                // total_material_seco pase de 0 a >0, así que se corrige el lote de bruto a seco
                // (ajusta toneladas + kardex AJUSTE_MERMA si no hubo salidas).
                await this.inventarioService.triggerAlActualizarAnalisis(
                    { total_material_seco: entrada.total_material_seco },
                    { id: data.id_entrada, total_material_seco, porcentaje_humedad: data.porcentaje_humedad },
                    conn
                );

                // Persiste (o crea) el excedente de la entrada en la tabla Excedente.
                await this.sincronizarExcedente(data.id_entrada, excedente_calculado, conn);

            } else if (data.id_tipo_analisis === 2) {
                // TIPO 2: CONCENTRADO
                if (!data.id_material_concentrado) throw AppError.validacion("id_material_concentrado es requerido para análisis tipo 2");
                const lote = await this.concentradoRepo.obtenerLotePorId(data.id_material_concentrado, conn);
                if (!lote) throw AppError.noEncontrado("Lote de concentrado no encontrado");

                const toneladas_brutas = lote.toneladas_humedo || data.toneladas || 0;
                const toneladas_humedas = toneladas_brutas * porcentaje_decimal;
                const toneladas_secas = toneladas_brutas - toneladas_humedas;
                
                data.toneladas_humedas = toneladas_humedas;
                data.toneladas_secas = toneladas_secas;
                // au_concentrado es el TOTAL de gramos; el tenor (gr/ton) = total / material seco.
                data.au_gr_x_ton = toneladas_secas > 0 ? data.au_concentrado / toneladas_secas : 0;
                data.ag_gr_x_ton = toneladas_secas > 0 ? data.ag_concentrado / toneladas_secas : 0;

                await this.analisisRepo.insertar(data, conn);
            } else {
                throw AppError.validacion("Tipo de análisis no soportado");
            }

            await conn.commit();
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async obtenerCabezaPorEntrada(id_entrada: number): Promise<any | null> {
        return await this.analisisRepo.obtenerCabezaPorEntrada(id_entrada);
    }

    listarTodos(f: { id_tipo_analisis?: number; id_minero?: number; id_mina?: number; estado_pago?: string; desde?: string; hasta?: string }): Promise<any[]> {
        return this.analisisRepo.listarTodos(f);
    }

    async obtenerTodosPorEntrada(id_entrada: number): Promise<any[]> {
        return await this.analisisRepo.obtenerTodosPorEntrada(id_entrada);
    }

    async actualizarAnalisis(identificador: string | number, data: any): Promise<void> {
        const pool = Database.getInstance();
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const analisisExistente = await this.analisisRepo.obtenerPorIdentificador(identificador, conn);
            if (!analisisExistente) throw AppError.noEncontrado('Análisis no encontrado.');

            let porcentaje_decimal = analisisExistente.porcentaje_humedad;
            if (data.porcentaje_humedad !== undefined) {
                porcentaje_decimal = data.porcentaje_humedad > 1 ? data.porcentaje_humedad / 100 : data.porcentaje_humedad;
                data.porcentaje_humedad = porcentaje_decimal;
            }

            if (analisisExistente.id_tipo_analisis === 1) {
                let idEntradaActual = analisisExistente.id_entrada!;

                if (data.id_entrada !== undefined && data.id_entrada !== idEntradaActual) {
                    await this.materialRepo.resetearCalculos(idEntradaActual, conn);
                    idEntradaActual = data.id_entrada;
                }

                const entrada = await this.materialRepo.obtenerPorId(idEntradaActual, conn);
                if (!entrada) throw AppError.noEncontrado("Entrada no encontrada");

                // Base bruta: lo enviado > `ton` guardado > peso de llegada de la entrada (fallback).
                const toneladas_brutas = data.toneladas !== undefined
                    ? Number(data.toneladas)
                    : (Number(analisisExistente.ton) || Number(entrada.peso_llegada_planta));
                const toneladas_humedas = toneladas_brutas * porcentaje_decimal;
                const toneladas_secas = toneladas_brutas - toneladas_humedas;

                // Reafirmamos la base para que quede persistida en la columna `ton`.
                data.toneladas = toneladas_brutas;
                data.toneladas_humedas = toneladas_humedas;
                data.toneladas_secas = toneladas_secas;

                const au_concentrado = data.au_concentrado !== undefined ? data.au_concentrado : analisisExistente.au_concentrado;
                data.au_gr_x_ton = toneladas_secas > 0 ? au_concentrado / toneladas_secas : 0;

                const ag_concentrado = data.ag_concentrado !== undefined ? data.ag_concentrado : analisisExistente.ag_concentrado;
                data.ag_gr_x_ton = toneladas_secas > 0 ? ag_concentrado / toneladas_secas : 0;

                const success = await this.analisisRepo.actualizar(identificador, data, conn);
                if (!success) {
                    throw AppError.http(500, 'No se pudo actualizar el análisis.');
                }

                const gramos_humedad = toneladas_humedas;
                const total_material_seco = toneladas_secas;
                const tenor = data.au_falso !== undefined ? data.au_falso : analisisExistente.tenor_falso;
                const total_gramos_pago = total_material_seco * tenor;

                // El precio ya NO se calcula aquí ni se consulta Precio_Material (columna id_precio
                // y tabla eliminadas). Se asigna manualmente en la Fase 3:
                // PATCH /material/entradas/:id/precio. Aquí los campos de precio quedan en cero.
                const precio_por_gramo = 0;
                const precio_por_tonelada = 0;
                const precio_total = 0;

                // Excedente: solo si el tenor real (au_gr_x_ton) supera el umbral; tarifa configurable.
                const tenor_real = data.au_gr_x_ton || 0;
                const excedente_calculado = this.calcularExcedente(tenor_real, total_material_seco, data.tarifa_excedente_por_ton);
                const costo_cargue = 300000;
                const costo_bascula = 0;
                const costo_maquila = 0;
                const costo_adicional = 0;
                const tarifaVolqueta = await this.tarifaRepo.obtenerTarifaZonaOCalculo(entrada.zona_id, conn);
                const costo_volqueta = entrada.peso_llegada_planta * tarifaVolqueta;

                const total_costos_operativos = costo_cargue + costo_bascula + costo_maquila + costo_adicional + costo_volqueta;
                const total_material = precio_total + total_costos_operativos + excedente_calculado;

                const datosActualizados = {
                    porcentaje_humedad: porcentaje_decimal,
                    gramos_humedad,
                    total_material_seco,
                    tenor,
                    total_gramos: total_gramos_pago,
                    precio_por_gramo,
                    precio_por_tonelada,
                    precio_total,
                    excedente_calculado,
                    costo_cargue,
                    costo_bascula,
                    costo_maquila,
                    costo_adicional,
                    costo_volqueta,
                    total_costos_operativos,
                    total_material
                };

                await this.materialRepo.actualizarCompleto(entrada.id, datosActualizados as any, conn);
                await this.materialRepo.actualizarEstado(idEntradaActual, 'en_proceso' as any, conn);

                // [MIGRACIÓN TRIGGERS] Reemplaza a 'trg_after_update_mpe'. Corrige el lote de
                // bruto a seco la primera vez (cuando total_material_seco pasa de 0 a >0);
                // en re-ediciones (old > 0) el propio método no hace nada, igual que el trigger.
                await this.inventarioService.triggerAlActualizarAnalisis(
                    { total_material_seco: entrada.total_material_seco },
                    { id: entrada.id, total_material_seco, porcentaje_humedad: porcentaje_decimal },
                    conn
                );

                // Persiste (o actualiza) el excedente de la entrada en la tabla Excedente.
                await this.sincronizarExcedente(entrada.id, excedente_calculado, conn);
            } else if (analisisExistente.id_tipo_analisis === 2) {
                // TIPO 2: CONCENTRADO
                let idLoteActual = analisisExistente.id_material_concentrado!;

                if (data.id_material_concentrado !== undefined && data.id_material_concentrado !== idLoteActual) {
                    idLoteActual = data.id_material_concentrado;
                }

                const lote = await this.concentradoRepo.obtenerLotePorId(idLoteActual, conn);
                if (!lote) throw AppError.noEncontrado("Lote de concentrado no encontrado");

                const toneladas_brutas = lote.toneladas_humedo || data.toneladas || 0;
                const toneladas_humedas = toneladas_brutas * porcentaje_decimal;
                const toneladas_secas = toneladas_brutas - toneladas_humedas;
                
                data.toneladas_humedas = toneladas_humedas;
                data.toneladas_secas = toneladas_secas;

                const au_concentrado = data.au_concentrado !== undefined ? data.au_concentrado : analisisExistente.au_concentrado;
                data.au_gr_x_ton = toneladas_secas > 0 ? au_concentrado / toneladas_secas : 0;

                const ag_concentrado = data.ag_concentrado !== undefined ? data.ag_concentrado : analisisExistente.ag_concentrado;
                data.ag_gr_x_ton = toneladas_secas > 0 ? ag_concentrado / toneladas_secas : 0;

                const success = await this.analisisRepo.actualizar(identificador, data, conn);
                if (!success) {
                    throw AppError.http(500, 'No se pudo actualizar el análisis.');
                }
            } else {
                throw AppError.validacion("Tipo de análisis no soportado");
            }

            await conn.commit();
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async agregarValorAnalisis(identificador: string | number, valor_analisis: number): Promise<void> {
        const success = await this.analisisRepo.actualizarValor(identificador, valor_analisis);
        if (!success) {
            throw AppError.http(500, 'No se pudo actualizar el valor del análisis o no se encontró.');
        }
    }

    async eliminarAnalisis(id: number): Promise<void> {
        const pool = Database.getInstance();
        const conn = await pool.getConnection();
        try {
            await conn.beginTransaction();

            const analisis = await this.analisisRepo.obtenerPorId(id, conn);
            if (!analisis) throw new HttpError(404, 'Análisis no encontrado');

            // Regla: solo se bloquea si la entrada ya salió en un viaje o está pagada.
            // El estado 'en_proceso' lo produce el propio análisis de cabeza, así que borrarlo
            // es válido: más abajo se revierte la entrada a 'pendiente' con resetearCalculos.
            if (analisis.id_entrada) {
                const entrada = await this.materialRepo.obtenerPorId(analisis.id_entrada, conn);
                if (entrada && (entrada.estado === EstadoEntrada.INCLUIDA_VIAJE || entrada.estado === EstadoEntrada.PAGADA)) {
                    throw new HttpError(409, `No se puede eliminar el análisis: la entrada está en estado '${entrada.estado}'.`, 'ANALISIS_NO_ELIMINABLE');
                }
            }

            await this.analisisRepo.eliminar(id, conn);

            // Si era análisis de Cabeza (tipo 1), se revierten los cálculos derivados en la entrada.
            if (analisis.id_tipo_analisis === 1 && analisis.id_entrada) {
                await this.materialRepo.resetearCalculos(analisis.id_entrada, conn);
            }

            await conn.commit();
        } catch (error) {
            await conn.rollback();
            throw error;
        } finally {
            conn.release();
        }
    }

    async obtenerPorId(id: number): Promise<Analisis | null> {
        return this.analisisRepo.obtenerPorId(id);
    }

    async listarPorMinero(id_minero: number): Promise<any[]> {
        return this.analisisRepo.listarPorMinero(id_minero);
    }

    async listarPorMina(id_mina: number): Promise<any[]> {
        return this.analisisRepo.listarPorMina(id_mina);
    }

    async listarPorFecha(fecha: string): Promise<any[]> {
        return this.analisisRepo.listarPorFecha(fecha);
    }

    async obtenerAnalisisDeConcentrado(id_lote: number): Promise<any[]> {
        return this.analisisRepo.obtenerAnalisisDeConcentrado(id_lote);
    }

    async actualizarEstadoPago(id: number, estado: EstadoPagoAnalisis): Promise<void> {
        await this.analisisRepo.actualizarEstadoPago(id, estado);
    }
}