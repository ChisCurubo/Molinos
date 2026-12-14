import { Router } from 'express';
import { factory } from '../../config/factory';
import { requireRole } from '../../helpers/auth.middleware';

const router = Router();
const ctrl = factory.informes.getInformesController();

// Cada dashboard tiene su propio rol (chris, super admin, pasa siempre; el rol 1 ve todos).
const MATERIAL = requireRole([1, 3, 8, 9]); // Victoria, Valeria y Mafe
const PAGOS = requireRole([1, 2, 6, 8]);   // dashboard 'Pagos y caja' (+ Mafe)
const FINANZAS = requireRole([1, 2, 6]);   // Juliana (tesorería) y Ángela

/**
 * @swagger
 * tags:
 *   name: Informes
 *   description: Dashboards con datos ya procesados (solo lectura)
 */

/**
 * @swagger
 * /informes/dashboard/material:
 *   get:
 *     summary: Dashboard de Material y viajes (entradas, tenor, mineros, minas, inventario, viajes)
 *     description: Sin parámetros devuelve los últimos 6 meses calendario. Los meses sin datos vienen en cero.
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series mensuales, rankings, distribuciones y alertas }
 *       400: { description: Fechas inválidas }
 */
router.get('/dashboard/material', MATERIAL, ctrl.material);

/**
 * @swagger
 * /informes/dashboard/procesamiento:
 *   get:
 *     summary: Dashboard de Procesamiento y análisis (lotes de concentrado, maquila, merma, laboratorio)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series mensuales, distribuciones, lotes recientes y alertas }
 *       400: { description: Fechas inválidas }
 */
router.get('/dashboard/procesamiento', MATERIAL, ctrl.procesamiento);

// ---------------------------------------------------------------- Analítica de planta
const ana = factory.informes.getAnaliticaController();

/**
 * @swagger
 * /informes/trazabilidad/lote/{id}:
 *   get:
 *     summary: Trazabilidad de un lote (entradas → lote → concentrado → viaje) con etapas, oro, costos, tiempos y advertencias
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: path, name: id, required: true, schema: { type: integer } }
 *     responses:
 *       200: { description: Recorrido completo del lote }
 *       404: { description: Lote no encontrado }
 */
router.get('/trazabilidad/lote/:id', MATERIAL, ana.trazabilidadLote);

/**
 * @swagger
 * /informes/dashboard/viajes:
 *   get:
 *     summary: Cumplimiento de viajes (oro comprado vs vendido, merma, recuperación, planta vs SGS, semáforo)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, serie mensual, semáforo y un registro por viaje }
 */
router.get('/dashboard/viajes', MATERIAL, ana.viajes);

/**
 * @swagger
 * /informes/dashboard/calidad:
 *   get:
 *     summary: Calidad por mina y minero (tenor, humedad, consistencia, tendencia mensual)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, ranking por mina y minero, tendencia del tenor y distribución de humedad }
 */
router.get('/dashboard/calidad', MATERIAL, ana.calidad);

/**
 * @swagger
 * /informes/dashboard/rentabilidad:
 *   get:
 *     summary: Rentabilidad por mina (costos directos, excedente, costo por gramo y por tonelada)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, desglose de costos, serie mensual y ranking de minas }
 */
router.get('/dashboard/rentabilidad', MATERIAL, ana.rentabilidad);

/**
 * @swagger
 * /informes/dashboard/ciclo:
 *   get:
 *     summary: Tiempo de ciclo (días de acopio, proceso y espera hasta el viaje por lote)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: Promedios, serie mensual, lotes más lentos y lotes abiertos más viejos }
 */
router.get('/dashboard/ciclo', MATERIAL, ana.ciclo);

/**
 * @swagger
 * /informes/dashboard/laboratorio:
 *   get:
 *     summary: Laboratorio (cobertura de análisis y brecha entre el tenor pagado y el analizado)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: Cobertura, brecha de tenor por mes y mina, mayores brechas y alertas }
 */
router.get('/dashboard/laboratorio', MATERIAL, ana.laboratorio);

// ---------------------------------------------------------------- Finanzas (Pagos y Nómina)
const fin = factory.informes.getFinanzasController();

/**
 * @swagger
 * /informes/dashboard/pagos:
 *   get:
 *     summary: Dashboard de Pagos (tesorería) - flujo de caja real, cuentas por pagar y cobrar, antigüedad de saldos, acreedores y pagos operativos
 *     description: |
 *       Dinero real = misma regla del flujo de caja (se excluyen saldo_a_favor, descuento_nomina y descuento_flete).
 *       Las cuentas por pagar/cobrar, la antigüedad y los acreedores son la foto de HOY; el flujo y los gastos dependen del rango.
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, flujo por mes, categorías, antigüedad, acreedores, vencimientos, préstamos y alertas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/pagos', PAGOS, fin.pagos);

/**
 * @swagger
 * /informes/dashboard/nomina:
 *   get:
 *     summary: Dashboard de Nómina (liquidaciones por quincena, turnos, ausentismo, bonos y préstamos a empleados)
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series por quincena y mes, distribuciones, top de empleados y alertas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/nomina', FINANZAS, fin.nomina);

// ---------------------------------------------------------------- Gestión financiera (gastos, ingresos, préstamos, impuestos, resumen)
const ges = factory.informes.getGestionController();

/**
 * @swagger
 * /informes/dashboard/gastos:
 *   get:
 *     summary: Gastos por sección y categoría con su % del total, tendencia mensual y comparación con el periodo anterior
 *     description: Gasto causado = cuentas por pagar creadas en el rango; gasto pagado = dinero real que salió. Separa operación, inversión y movimientos financieros.
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, secciones con sus categorías, series por mes, mayores gastos y terceros, alertas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/gastos', FINANZAS, ges.gastos);

/**
 * @swagger
 * /informes/dashboard/ingresos:
 *   get:
 *     summary: De dónde entra el dinero (financiación, capital, ventas, cobros), por mes y cuenta, y cuentas por cobrar
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series por origen, fuentes, cuentas bancarias, cobros y antigüedad de lo por cobrar }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/ingresos', FINANZAS, ges.ingresos);

/**
 * @swagger
 * /informes/dashboard/prestamos:
 *   get:
 *     summary: Préstamos financieros (deuda de la empresa) y préstamos a empleados (por cobrar), con intereses, abonos y seguimiento
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series, detalle de cada préstamo y alertas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/prestamos', FINANZAS, ges.prestamos);

/**
 * @swagger
 * /informes/dashboard/impuestos:
 *   get:
 *     summary: Impuestos (4x1000), retenciones, IVA y su peso sobre el gasto
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: KPIs, series, desglose por cuenta y por concepto de retención, alertas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/impuestos', FINANZAS, ges.impuestos);

/**
 * @swagger
 * /informes/dashboard/resumen-financiero:
 *   get:
 *     summary: Tablero ejecutivo - lo principal de ingresos, gastos, nómina, impuestos y préstamos con variación contra el periodo anterior
 *     tags: [Informes]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { in: query, name: desde, schema: { type: string, format: date } }
 *       - { in: query, name: hasta, schema: { type: string, format: date } }
 *     responses:
 *       200: { description: Indicadores con variación, posición de hoy, razones financieras y alertas priorizadas }
 *       403: { description: Rol sin acceso }
 */
router.get('/dashboard/resumen-financiero', FINANZAS, ges.resumen);

export default router;
