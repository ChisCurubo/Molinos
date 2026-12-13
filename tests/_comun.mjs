// Helper compartido de las pruebas de endpoints.
// El backend NO acepta URLs escritas a mano: `comprobante_url` y similares solo se llenan con un archivo
// realmente subido (multipart, ver src/helpers/upload.middleware.ts). Si el body de la prueba trae esos
// campos, se reemplazan por la subida de un PNG de 1x1; si no los trae, va JSON normal.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAfbLI3wAAAABJRU5ErkJggg==', 'base64');
// campo del body -> campo de archivo en multipart
const ARCHIVOS = { comprobante_url: 'comprobante', foto_factura_url: 'foto_factura', contrato_url: 'contrato', acpm_comprobante_url: 'acpm_comprobante' };

export async function enviar(base, token, method, p, body) {
    const auth = token ? { Authorization: `Bearer ${token}` } : {};
    let init;
    const subir = [];
    if (body && typeof body === 'object') {
        body = JSON.parse(JSON.stringify(body));
        for (const [k, campo] of Object.entries(ARCHIVOS)) {
            if (body[k]) { delete body[k]; subir.push(campo); }
            if (body.abono?.[k]) { delete body.abono[k]; subir.push(campo); } // POST /cxc lleva el comprobante dentro de `abono`
        }
    }
    if (subir.length) {
        const fd = new FormData();
        fd.append('datos', JSON.stringify(body));
        for (const campo of new Set(subir)) fd.append(campo, new Blob([PNG], { type: 'image/png' }), `${campo}.png`);
        init = { method, headers: auth, body: fd };
    } else {
        init = { method, headers: { 'Content-Type': 'application/json', ...auth }, body: body ? JSON.stringify(body) : undefined };
    }
    const r = await fetch(base + p, init);
    let j; try { j = await r.json(); } catch { j = null; }
    // El backend deja el token en una cookie httpOnly (el cuerpo solo lo trae con TOKEN_EN_BODY=true). Para que las
    // pruebas sigan leyendo `data.token` del login, se copia de la cookie; el backend acepta el mismo valor como Bearer.
    if (p.endsWith('/auth/login') && j?.data && !j.data.token) {
        const ck = (r.headers.getSetCookie?.() ?? []).find(c => c.startsWith('token='));
        if (ck) j.data.token = ck.split(';')[0].slice('token='.length);
    }
    return { status: r.status, j };
}
