import { Router } from 'express';
import { factory } from '../../config/factory';

const router = Router();
const ctrl = factory.material.getTarifaCalculoController();

/**
 * @swagger
 * tags:
 *   name: Tarifas de Cálculo
 *   description: Tarifas globales (p. ej. flete_ton_seca). Se editan, no se borran ni se les cambia el código.
 */

/**
 * @swagger
 * /material/tarifa-calculo:
 *   get:
 *     summary: Listar las tarifas de cálculo
 *     tags: [Tarifas de Cálculo]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       200: { description: Lista de tarifas }
 *   post:
 *     summary: Crear una tarifa (codigo único en minúsculas/guion bajo, valor >= 0)
 *     tags: [Tarifas de Cálculo]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [codigo, valor]
 *             properties:
 *               codigo: { type: string, example: nueva_tarifa }
 *               valor: { type: number, example: 15000 }
 *               descripcion: { type: string }
 *               vigente_desde: { type: string, format: date }
 *     responses:
 *       201: { description: Tarifa creada }
 *       409: { description: Código ya existe }
 */
router.get('/', ctrl.listar);
router.post('/', ctrl.crear);

/**
 * @swagger
 * /material/tarifa-calculo/{id}:
 *   get:
 *     summary: Ver una tarifa
 *     tags: [Tarifas de Cálculo]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: La tarifa }
 *       404: { description: No existe }
 *   patch:
 *     summary: Editar valor, descripcion o vigente_desde (el codigo no cambia)
 *     tags: [Tarifas de Cálculo]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Tarifa actualizada }
 */
router.get('/:id', ctrl.obtener);
router.patch('/:id', ctrl.actualizar);

export default router;
