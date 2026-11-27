import { Router } from 'express';
import { factory } from '../../config/factory';

const router = Router();
const ctrl = factory.material.getPesoFinalController();

/**
 * @swagger
 * tags:
 *   name: Peso Final Transfigura
 *   description: Lado SGS/Transfigura de un viaje (peso y tenores finales). Una fila por viaje.
 */

/**
 * @swagger
 * /material/peso-final:
 *   get:
 *     summary: Listar registros de peso final (opcional por viaje)
 *     tags: [Peso Final Transfigura]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: id_viaje, schema: { type: integer } }
 *     responses:
 *       200: { description: Lista }
 *   post:
 *     summary: Registrar el peso final de un viaje (409 si ya tiene uno)
 *     tags: [Peso Final Transfigura]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [id_viaje, fecha]
 *             properties:
 *               id_viaje: { type: integer }
 *               fecha: { type: string, format: date }
 *               peso_neto: { type: number }
 *               peso_seco: { type: number }
 *               tenor_inicial_sgs_au: { type: number }
 *               tenor_inicial_sgs_ag: { type: number }
 *               tenor_inicial_sgs_cu: { type: number }
 *               tenor_final_peru_au: { type: number }
 *               tenor_final_peru_ag: { type: number }
 *               arsenico_final_peru: { type: number }
 *               infopath_au: { type: number }
 *               infopath_ag: { type: number }
 *     responses:
 *       201: { description: Creado }
 */
router.get('/', ctrl.listar);
router.post('/', ctrl.crear);

/**
 * @swagger
 * /material/peso-final/{id}:
 *   get:
 *     summary: Detalle
 *     tags: [Peso Final Transfigura]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: integer } }]
 *     responses: { 200: { description: Registro } }
 *   put:
 *     summary: Editar (campos enviados)
 *     tags: [Peso Final Transfigura]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: integer } }]
 *     responses: { 200: { description: Actualizado } }
 *   delete:
 *     summary: Eliminar
 *     tags: [Peso Final Transfigura]
 *     security: [{ bearerAuth: [] }]
 *     parameters: [{ in: path, name: id, required: true, schema: { type: integer } }]
 *     responses: { 200: { description: Eliminado } }
 */
router.get('/:id', ctrl.obtener);
router.put('/:id', ctrl.actualizar);
router.delete('/:id', ctrl.eliminar);

export default router;
