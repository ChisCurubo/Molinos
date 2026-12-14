import { Router } from 'express';
import { factory } from '../../config/factory';

const router = Router();
const ctrl = factory.material.getReporteController();
const plantilla = factory.material.getPlantillaController();

/**
 * @swagger
 * tags:
 *   name: Reportes de Viaje
 *   description: INF + COSTEO + DETALLADOS (solo lectura, todo calculado al consultar)
 */

/**
 * @swagger
 * /material/reportes/viajes:
 *   get:
 *     summary: Consolidado de varios viajes o de un mes (suma de los INF y COSTEO)
 *     tags: [Reportes de Viaje]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: ids, schema: { type: string }, description: 'Ids separados por coma (1,2,3)' }
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *       - { in: query, name: id_minero, schema: { type: integer }, description: 'Solo viajes donde aportó ese minero; números recortados a su parte de cada lote' }
 *       - { in: query, name: maquila, schema: { type: string, enum: [proporcional, guardada], default: proporcional } }
 *       - { in: query, name: detallado, schema: { type: string, enum: ['0', '1'] }, description: 'Incluir DETALLADO por lote' }
 *     responses:
 *       200: { description: Consolidado + un reporte por viaje }
 */
router.get('/viajes', ctrl.viajes);

/**
 * @swagger
 * /material/reportes/viajes/excel:
 *   get:
 *     summary: Excel del reporte de viaje (INF + COSTEO + CONSOLIDADO + DET por lote), con fórmulas vivas en el DETALLADO
 *     description: |
 *       Responde el ARCHIVO .xlsx (no JSON). Es el mismo servicio de GET /reportes/viajes?detallado=1.
 *       Úsalo con fetch autenticado + blob(); no con un enlace directo. Los errores sí son JSON estándar.
 *     tags: [Reportes de Viaje]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: ids, schema: { type: string }, description: 'Ids separados por coma (1,2,3)' }
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *       - { in: query, name: id_minero, schema: { type: integer } }
 *       - { in: query, name: maquila, schema: { type: string, enum: [proporcional, guardada], default: proporcional } }
 *     responses:
 *       200:
 *         description: Archivo Excel
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema: { type: string, format: binary }
 *       400: { description: Parámetros inválidos (JSON de error estándar) }
 *       404: { description: Viaje no encontrado (JSON de error estándar) }
 */
router.get('/viajes/excel', plantilla.reporteViajes);

/**
 * @swagger
 * /material/reportes/viaje/{id}:
 *   get:
 *     summary: Reporte de un viaje (INF + COSTEO + DETALLADO de cada lote)
 *     tags: [Reportes de Viaje]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *       - { in: query, name: maquila, schema: { type: string, enum: [proporcional, guardada], default: proporcional } }
 *     responses:
 *       200: { description: Reporte del viaje }
 *       404: { description: Viaje no encontrado }
 */
router.get('/viaje/:id', ctrl.viaje);

/**
 * @swagger
 * /material/reportes/lote/{id}:
 *   get:
 *     summary: DETALLADO de un lote (volquetas, reparto entre viajes, saldo y merma)
 *     tags: [Reportes de Viaje]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Detallado del lote }
 *       404: { description: Lote no encontrado }
 */
router.get('/lote/:id', ctrl.lote);

/**
 * @swagger
 * /material/reportes/minero/{id}:
 *   get:
 *     summary: DETALLADO de un minero (sus volquetas en el rango, con el lote en que se procesaron)
 *     tags: [Reportes de Viaje]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: Detallado del minero }
 */
router.get('/minero/:id', ctrl.minero);

export default router;
