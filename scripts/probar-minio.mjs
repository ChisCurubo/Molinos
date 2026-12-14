// Prueba del almacenamiento contra un MinIO REAL: subir, leer y borrar con el código compilado de la API.
// Uso (con MinIO corriendo):  MINIO_ENDPOINT=127.0.0.1 MINIO_PORT=9000 MINIO_ACCESS_KEY=... MINIO_SECRET_KEY=... \
//        npx tsc && node scripts/probar-minio.mjs
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(import.meta.url);
const { Client } = require('minio');
const { MinioStorage } = require(resolve('build/repositories/archivos/minio.storage.js'));

const e = process.env;
for (const k of ['MINIO_ENDPOINT', 'MINIO_ACCESS_KEY', 'MINIO_SECRET_KEY']) if (!e[k]) { console.error(`falta ${k}`); process.exit(2); }
const bucket = `prueba-${Date.now()}`;
const cliente = new Client({ endPoint: e.MINIO_ENDPOINT, port: Number(e.MINIO_PORT ?? 9000), useSSL: false, accessKey: e.MINIO_ACCESS_KEY, secretKey: e.MINIO_SECRET_KEY });
const st = new MinioStorage(cliente, bucket);
let fallos = 0;
const check = (n, ok, d = '') => { console.log(`${ok ? '✅' : '❌'} ${n} ${d}`); if (!ok) fallos++; };

try {
    const est = await st.estado();
    check('estado(): MinIO responde y crea el bucket', est.ok === true, JSON.stringify(est));
    const key = 'comprobantes/2026/12/00000000-0000-0000-0000-000000000000.pdf';
    const datos = Buffer.from('%PDF-1.4 prueba de almacenamiento ' + 'x'.repeat(2000));
    await st.put(key, datos, 'application/pdf'); check('put(): sube un archivo', true); // si lanzara, cae al catch
    const got = await st.get(key);
    check('get(): lo encuentra con su tipo y tamaño', !!got && got.contentType === 'application/pdf' && got.size === datos.length, got ? `tipo=${got.contentType} tamaño=${got.size}` : 'null');
    if (got) { const partes = []; for await (const c of got.stream) partes.push(c); check('get(): el contenido es idéntico', Buffer.concat(partes).equals(datos)); }
    await st.remove(key); check('remove(): lo borra', true); // el efecto real se comprueba en la línea siguiente
    check('get(): después de borrar devuelve null', (await st.get(key)) === null);
} catch (err) { console.error('💥', err?.message ?? err); fallos++; }
finally { try { await cliente.removeBucket(bucket); } catch { /* el bucket de prueba puede no existir */ } }
console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo OK');
process.exit(fallos ? 1 : 0);
