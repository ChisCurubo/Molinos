import { paginable } from '../../helpers/paginacion';
import { Router } from 'express';
import { factory } from '../../config/factory';

import { upComprobante } from '../../helpers/upload.middleware';
import { validarDinero } from '../../helpers/validar.middleware';
const router = Router();
const c = factory.pagos.getPagoMaterialController();

// Abonos (rutas específicas primero, antes de /:id)
router.get('/abonos', paginable({ sql: true }), c.listarAbonos);
router.patch('/abonos/:idAbono', upComprobante, validarDinero, c.actualizarAbono);
router.delete('/abonos/:idAbono', c.eliminarAbono);

// Cuentas de grupo (material)
router.post('/', c.crearCuenta);
router.get('/', paginable(), c.listar);
router.get('/:id', c.detalle);
router.patch('/:id', c.actualizarCuenta);
router.delete('/:id', c.anularCuenta);
router.post('/:id/abonos', upComprobante, validarDinero, c.registrarAbono);

export default router;
