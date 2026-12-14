import { Request, Response } from 'express';
import { IMaterialEntradaService, ITipoMaterialService, IPrecioMaterialService, ITarifaCalculoService, IProveedorService, IMinaService } from '../../ports/material/service_port/material.service.interface';
import { MaterialPlantaEntradaService as MaterialEntradaService, TipoMaterialService, PrecioMaterialService, TarifaCalculoService, ProveedorService } from '../../services/material/material.service';
import { MinaService } from '../../services/material/mina.service';
import { CreateMaterialEntradaDTO } from '../../models/material/sql/material_planta_entrada.sql';
import { CreateAnalisisDTO } from '../../models/material/sql/analisis.sql';

import { fail } from '../../errors/responder';
import { AppError } from '../../errors/app-error';
import { armarMeta, leerOrden, leerPaginacion } from '../../helpers/paginacion';

// Columnas por las que se puede ordenar GET /material/entradas (?orden=campo | ?orden=-campo).
const ORDEN_ENTRADAS: Record<string, string> = {
    fecha_llegada: 'mpe.fecha_llegada', numero_volqueta: 'mpe.numero_volqueta', mina: 'mi.nombre', minero: 'mn.nombre',
    peso_llegada_planta: 'mpe.peso_llegada_planta', tenor: 'mpe.tenor', precio_total: 'mpe.precio_total', estado: 'mpe.estado',
};

// Global repository removed to use DI
const ok = (res: Response, data: any, meta?: any) => res.status(200).json({ success: true, data, ...(meta && { meta }) });
const err = (res: Response, e: any) => fail(res, e);

export class MaterialEntradaController {
    private service: IMaterialEntradaService;

    constructor(service: IMaterialEntradaService) {
        this.service = service;
    }

    public registrarLlegada = async (req: Request, res: Response): Promise<void> => {
        try {
            const data: CreateMaterialEntradaDTO = req.body;
            if (!data.numero_volqueta || !data.id_mina || !data.id_tipo_material || !data.peso_llegada_planta) {
                fail(res, AppError.http(400, 'Faltan campos obligatorios'));
                return;
            }
            const id = await this.service.registrarLlegada(data);
            res.status(201).json({ success: true, message: 'Entrada registrada', id });
        } catch (error: any) {
            fail(res, error);
        }
    };


    public listarEntradas = async (req: Request, res: Response): Promise<void> => {
        try {
            const { fechaDesde, fechaHasta, estado, q } = req.query;
            const fecha = (v: unknown, nombre: string, defecto: string): string => {
                if (v === undefined || v === '') return defecto;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw AppError.peticionInvalida(`${nombre} debe tener formato AAAA-MM-DD`);
                return String(v);
            };
            const pag = leerPaginacion(req.query);
            const { filas, total } = await this.service.listarEntradas({
                fechaDesde: fecha(fechaDesde, 'fechaDesde', '2000-01-01'),
                fechaHasta: fecha(fechaHasta, 'fechaHasta', '2100-01-01'),
                estado: (estado as string) || '',
                q: q ? String(q).trim().slice(0, 60) : undefined,
                orden: leerOrden(req.query.orden, ORDEN_ENTRADAS, ''),
                ...pag,
            });
            res.status(200).json({ success: true, data: filas, meta: armarMeta(total, pag) });
        } catch (error: any) {
            fail(res, error);
        }
    };

    public pendientesLaboratorio = async (req: Request, res: Response): Promise<void> => {
        try {
            const entradas = await this.service.listarPendientesLaboratorio();
            res.status(200).json({ success: true, data: entradas });
        } catch (error: any) {
            fail(res, error);
        }
    };

    public getById = async (req: Request, res: Response): Promise<void> => {
        try {
            const data = await this.service.obtenerEntrada(Number(req.params.id));
            if (!data) { fail(res, AppError.http(404, 'Entrada no encontrada')); return; }
            ok(res, data);
        } catch (e) { err(res, e); }
    };

    public listarPorMinero = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.listarPorMinero(Number(req.params.id_minero))); } catch (e) { err(res, e); }
    };

    public listarPorMina = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.listarPorMina(Number(req.params.id_mina))); } catch (e) { err(res, e); }
    };

    public listarPorVehiculo = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.listarPorVehiculo(Number(req.params.id_vehiculo))); } catch (e) { err(res, e); }
    };

    public listarPorDueno = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.listarPorDueno(Number(req.params.id_dueno))); } catch (e) { err(res, e); }
    };

    public listarPorFecha = async (req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.listarPorFecha(String(req.params.fecha))); } catch (e) { err(res, e); }
    };

    public cambiarEstado = async (req: Request, res: Response): Promise<void> => {
        try {
            await this.service.actualizarEstado(Number(req.params.id), req.body.estado);
            ok(res, { updated: true });
        } catch (e) { err(res, e); }
    };

    // PATCH /material/entradas/:id/precio — Fase 3: asignar precio manual (por_gramo | por_tonelada).
    public asignarPrecio = async (req: Request, res: Response): Promise<void> => {
        try {
            const { precio_por_gramo, precio_por_tonelada } = req.body;
            const entrada = await this.service.asignarPrecio(Number(req.params.id), { precio_por_gramo, precio_por_tonelada });
            ok(res, entrada);
        } catch (e) { err(res, e); }
    };

    // GET /material/entradas/:id/gastos-operativos — desglose de costos + totales.
    public obtenerGastosOperativos = async (req: Request, res: Response): Promise<void> => {
        try {
            ok(res, await this.service.obtenerGastosOperativos(Number(req.params.id)));
        } catch (e) { err(res, e); }
    };

    // PATCH /material/entradas/:id/gastos-operativos — edita los costos y recalcula totales.
    public actualizarGastosOperativos = async (req: Request, res: Response): Promise<void> => {
        try {
            const { costo_cargue, costo_bascula, costo_maquila, costo_adicional, costo_volqueta } = req.body;
            const entrada = await this.service.actualizarGastosOperativos(Number(req.params.id), {
                costo_cargue, costo_bascula, costo_maquila, costo_adicional, costo_volqueta
            });
            ok(res, entrada);
        } catch (e) { err(res, e); }
    };

    public cancelar = async (req: Request, res: Response): Promise<void> => {
        try {
            if (!req.body.motivo) { fail(res, AppError.http(400, 'motivo es requerido')); return; }
            await this.service.cancelar(Number(req.params.id), req.body.motivo);
            ok(res, { cancelled: true });
        } catch (e) { err(res, e); }
    };

    public stats = async (_req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.estadisticas()); } catch (e) { err(res, e); }
    };

    public actualizar = async (req: Request, res: Response): Promise<void> => {
        try {
            const updated = await this.service.actualizarEntrada(Number(req.params.id), req.body);
            ok(res, updated);
        } catch (e) { err(res, e); }
    };

    public eliminar = async (req: Request, res: Response): Promise<void> => {
        try {
            await this.service.eliminarEntrada(Number(req.params.id));
            ok(res, { deleted: true });
        } catch (e) { err(res, e); }
    };
}

export class TipoMaterialController {
    private service: ITipoMaterialService;
    constructor(service: ITipoMaterialService) { this.service = service; }

    // GET /material/tipos-material — catálogo para el selector (cacheable en el front).
    public listar = async (_req: Request, res: Response): Promise<void> => {
        try { ok(res, await this.service.list()); } catch (e) { err(res, e); }
    };
}

export class PrecioMaterialController {
    private service: IPrecioMaterialService;
    constructor(service: IPrecioMaterialService) { this.service = service; }
    
    public buscarPrecio = async (req: Request, res: Response): Promise<void> => {
        try {
            const { idMinero, idZona, metodo, tenorFalso, fechaEntrada } = req.query;
            if (!metodo || !tenorFalso || !fechaEntrada) {
                fail(res, AppError.http(400, 'Faltan parámetros: metodo, tenorFalso, fechaEntrada'));
                return;
            }
            const precio = await this.service.buscarPrecio(
                idMinero ? Number(idMinero) : null,
                idZona ? Number(idZona) : null,
                metodo as string,
                Number(tenorFalso),
                fechaEntrada as string
            );
            res.status(200).json({ success: true, data: precio });
        } catch (error: any) {
            fail(res, error);
        }
    };

    public insertarLote = async (req: Request, res: Response): Promise<void> => {
        try {
            await this.service.insertarLote(req.body);
            res.status(201).json({ success: true, message: 'Tarifas registradas correctamente' });
        } catch (error: any) {
            fail(res, error);
        }
    };

    // GET /material/precios — lista con filtros: ?id_minero= ?id_zona= ?alcance=general ?activo=1
    public listar = async (req: Request, res: Response): Promise<void> => {
        try {
            const { id_minero, id_zona, alcance, activo } = req.query;
            const data = await this.service.listarPrecios({
                id_minero: id_minero ? Number(id_minero) : undefined,
                id_zona: id_zona ? Number(id_zona) : undefined,
                alcance: alcance as string | undefined,
                activo: activo === undefined ? undefined : (activo === 'true' || activo === '1')
            });
            res.status(200).json({ success: true, data });
        } catch (error: any) {
            fail(res, error);
        }
    };

    // PUT /material/precios/:id — edita un intervalo: desactiva el actual e inserta el reemplazo activo.
    public reemplazarIntervalo = async (req: Request, res: Response): Promise<void> => {
        try {
            const nuevoId = await this.service.reemplazarIntervalo(Number(req.params.id), req.body);
            res.status(200).json({ success: true, message: 'Intervalo reemplazado', id: nuevoId });
        } catch (error: any) {
            fail(res, error);
        }
    };
}

export class TarifaCalculoController {
    private service: ITarifaCalculoService;
    constructor(service: ITarifaCalculoService) { this.service = service; }

    public listar = async (_req: Request, res: Response): Promise<void> => {
        try { res.status(200).json({ success: true, data: await this.service.list() }); } catch (e) { fail(res, e); }
    };

    public obtener = async (req: Request, res: Response): Promise<void> => {
        try {
            const id = parseInt(req.params.id as string);
            if (isNaN(id)) { fail(res, AppError.peticionInvalida('ID de tarifa inválido')); return; }
            const t = await this.service.getById(id);
            if (!t) { fail(res, AppError.http(404, 'Tarifa no encontrada')); return; }
            res.status(200).json({ success: true, data: t });
        } catch (e) { fail(res, e); }
    };

    public crear = async (req: Request, res: Response): Promise<void> => {
        try { res.status(201).json({ success: true, data: await this.service.create(req.body) }); } catch (e) { fail(res, e); }
    };

    public actualizar = async (req: Request, res: Response): Promise<void> => {
        try {
            const id = parseInt(req.params.id as string);
            if (isNaN(id)) { fail(res, AppError.peticionInvalida('ID de tarifa inválido')); return; }
            res.status(200).json({ success: true, data: await this.service.update(id, req.body) });
        } catch (e) { fail(res, e); }
    };
}

export class ProveedorController {
    private service: IProveedorService;
    constructor(service: IProveedorService) { this.service = service; }
    // basic CRUD implementation...
}

export class MinaController {
    private service: IMinaService;
    constructor(service: IMinaService) { this.service = service; }
    // basic CRUD implementation...
}