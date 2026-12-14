// Ejecutar: npx ts-node --transpile-only tests/errores/red.test.ts
// Un fallo de red hacia la BD nunca debe llegar al cliente con IP/puerto, ni como 401.
import assert from 'node:assert/strict';
import { fail } from '../../src/errors/responder';

for (const code of ['EHOSTUNREACH', 'ECONNREFUSED', 'ENETUNREACH']) {
    const err: any = new Error(`connect ${code} 10.0.1.30:3306`);
    err.code = code;
    let status = 0, body: any;
    const res: any = {
        req: {}, getHeader: () => undefined, setHeader: () => {},
        status(s: number) { status = s; return this; }, json(b: any) { body = b; return this; },
    };
    fail(res, err, 401); // el login lo llama así
    assert.equal(status, 503, `${code}: debe ser 503`);
    assert.equal(body.code, 'SERVICE_UNAVAILABLE');
    assert.ok(!JSON.stringify(body).includes('10.0.1.30'), `${code}: filtró la IP`);
}
console.log('OK');
