import { Router } from 'express';
import authRoutes    from './auth/routes.auth';
import nominaRoutes  from './nomina/routes.nomina';
import pagosRoutes   from './pagos/routes.pagos';
import materialRoutes from './material/routes.material';
import infoRoutes    from './info/routes.info';
import inventarioProductosRoutes from './inventario_productos/routes.inventario_productos';
import { auditoria } from '../helpers/auditoria.middleware';
import archivosRoutes from './archivos/routes.archivos';
import healthRoutes from './health.routes';
import informesRoutes from './informes/routes.informes';
import { authMiddleware, requireAccess, requireRole } from '../helpers/auth.middleware';

const router = Router();
router.use(auditoria);

// Rutas públicas (login, forgot, reset)
router.use('/auth', authRoutes);
router.use('/health', healthRoutes); // público: healthcheck de Docker/Caddy

// Roles: 1 admin, 2 financiero(Juliana), 3 materiales(Vicky), 4 Valeria_volqueta (sin acceso hoy), 5 Ginna, 6 importaciones(Angela), 7 Cindy, 8 Mafe, 9 Valeria
// Roles 4, 5 (Ginna) y 7 (Cindy): SIN acceso a ningún módulo por decisión del usuario. chris (super admin) pasa siempre.
// Rol 9 (Valeria): volquetas, fletes, agua y llegadas. Rol 8 (Mafe): mulas, proveedores y agua.
type Acceso = { write: number[]; read?: number[] };
type Regla = [string[], Acceso]; // la primera regla cuyo prefijo coincide gana; si ninguna, aplica `porDefecto`
const enRuta = (path: string, lista: string[]) => lista.some(p => path === p || path.startsWith(p + '/'));
const porRuta = (reglas: Regla[], porDefecto: Acceso) => (req: any, res: any, next: any) =>
    requireAccess(reglas.find(([ps]) => enRuta(req.path, ps))?.[1] ?? porDefecto)(req, res, next);

const materialAccess = porRuta([
    [['/agua'],                              { write: [3, 9, 8], read: [1] }],
    [['/volqueta'],                          { write: [3, 9], read: [1] }],
    [['/mina/zona', '/mina/tarifa-zona'],    { write: [3, 9], read: [1] }],
    [['/mina', '/catalogo'],                 { write: [3], read: [1, 9] }],
    [['/entrada', '/entradas'],              { write: [3, 9], read: [1] }],
    [['/viajes/disponibles-mula'],           { write: [3], read: [1, 8] }],
], { write: [3], read: [1] });

const pagosAccess = porRuta([
    [['/mulas'],                { write: [2, 3, 6, 8], read: [1] }],
    [['/proveedores'],          { write: [2, 6, 8], read: [1, 3] }],
    [['/cuentas'],              { write: [2, 6], read: [1, 3, 9, 8] }],
    [['/flete'],                { write: [2, 3, 9, 6], read: [1] }],
    [['/agua'],                 { write: [2, 3, 9, 6], read: [1, 8] }],
    [['/material', '/combustible'], { write: [2, 3, 6], read: [1] }],
], { write: [2, 6], read: [1] });

router.use('/material', authMiddleware, materialAccess, materialRoutes);
router.use('/nomina',   authMiddleware, requireAccess({ write: [2, 6], read: [1] }), nominaRoutes);
router.use('/pagos',    authMiddleware, pagosAccess, pagosRoutes);
router.use('/informes', authMiddleware, informesRoutes); // el rol se exige por dashboard, dentro del router
router.use('/archivos', authMiddleware, requireRole([1, 2, 3, 6, 8, 9]), archivosRoutes);
router.use('/info',     authMiddleware, requireRole([1, 2, 3, 6, 8, 9]), infoRoutes);
router.use('/inventario-productos', authMiddleware, requireAccess({ write: [3], read: [1, 2, 6] }), inventarioProductosRoutes);

export default router;
