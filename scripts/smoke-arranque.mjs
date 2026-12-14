// Prueba de arranque (smoke). Levanta build/app.js como en producción (modo oracle, MinIO, ENV=production) con una BD
// inalcanzable y exige que la API responda /api/v1/health. Habría atrapado el MODULE_NOT_FOUND de stream-json:
// ese error aparece al CARGAR los módulos, antes de tocar la BD, y en Windows ni se ve (no distingue mayúsculas).
// Uso:  npx tsc && node scripts/smoke-arranque.mjs [ruta/a/app.js]      (exit 0 = OK, 1 = falla)
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const app = resolve(process.argv[2] ?? 'build/app.js');
const PUERTO = 39005;
const LIMITE_MS = 25_000;
const env = {
    ...process.env, APP_MODE: 'oracle', ENV: 'production', NODE_ENV: 'production', SERVER_PORT: String(PUERTO),
    JWT_SECRET: 'smoke-test-'.padEnd(60, 'x'),
    DB_HOST: '127.0.0.1', DB_PORT: '1', DB_USER: 'smoke', DB_PASSWORD: 'smoke', DB_SSL: 'false',   // BD que no existe
    STORAGE_DRIVER: 'minio', MINIO_ENDPOINT: '127.0.0.1', MINIO_PORT: '1', MINIO_ACCESS_KEY: 'smoke', MINIO_SECRET_KEY: 'smokesmoke',
};
let log = '';
const hijo = spawn(process.execPath, [app], { env, stdio: ['ignore', 'pipe', 'pipe'] });
hijo.stdout.on('data', d => { log += d; });
hijo.stderr.on('data', d => { log += d; });
let salio = null;
hijo.on('exit', c => { salio = c; });

const MODULO_FALTA = /MODULE_NOT_FOUND|Cannot find module|ERR_REQUIRE_ESM|ERR_MODULE_NOT_FOUND/;
const fin = (ok, msg) => {
    hijo.kill();
    console.log(`${ok ? '✅' : '❌'} smoke de arranque: ${msg}`);
    if (!ok) console.log('--- últimas líneas del log ---\n' + log.split('\n').slice(-25).join('\n'));
    process.exit(ok ? 0 : 1);
};

const t0 = Date.now();
while (Date.now() - t0 < LIMITE_MS) {
    if (MODULO_FALTA.test(log)) fin(false, 'falta un módulo al cargar la aplicación (dependencia rota)');
    if (salio !== null) fin(false, `el proceso terminó solo (código ${salio}) antes de responder`);
    try {
        const r = await fetch(`http://127.0.0.1:${PUERTO}/api/v1/health`, { signal: AbortSignal.timeout(3000) });
        const j = await r.json();
        // La BD no existe: db debe ser "error" y aun así la API debe estar viva (arranque tolerante).
        if (r.status === 200 && j?.success) fin(true, `responde en ${Date.now() - t0} ms (db=${j.data?.db}, catálogos cargados=${j.data?.catalogos?.cargada})`);
    } catch { /* todavía arrancando */ }
    await new Promise(r => setTimeout(r, 500));
}
fin(false, `no respondió /health en ${LIMITE_MS / 1000} s`);
