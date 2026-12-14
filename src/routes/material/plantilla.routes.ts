import { Router } from 'express';
import { factory } from '../../config/factory';

const router = Router();
const ctrl = factory.material.getPlantillaController();

/**
 * @swagger
 * tags:
 *   name: Plantillas Excel
 *   description: Excel generados en el backend (responden el archivo, no JSON)
 */

/**
 * @swagger
 * /material/plantillas/costeo-anual:
 *   get:
 *     summary: Excel "RESUMEN DE MATERIALES PARA COSTEO {año}" (identidad por minero, 12 meses, resumen e inventario)
 *     description: |
 *       Responde el ARCHIVO .xlsx (no JSON). Úsalo con fetch autenticado + blob(); no con un enlace directo.
 *       Un año sin datos devuelve un archivo válido con las filas listas para llenar a mano.
 *     tags: [Plantillas Excel]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: anio, schema: { type: integer }, description: 'Año por fecha de llegada a planta (default: el actual)' }
 *       - { in: query, name: viajes, schema: { type: string, enum: [despachados, todos], default: despachados }, description: 'despachados = viajes con estado despachado; todos = también los almacenados' }
 *     responses:
 *       200:
 *         description: Archivo Excel
 *         content:
 *           application/vnd.openxmlformats-officedocument.spreadsheetml.sheet:
 *             schema: { type: string, format: binary }
 *       400: { description: Parámetros inválidos (JSON de error estándar) }
 */
router.get('/costeo-anual', ctrl.costeoAnual);

export default router;
