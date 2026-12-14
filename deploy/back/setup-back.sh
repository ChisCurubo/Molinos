#!/usr/bin/env bash
# Instala/actualiza el BACKEND (API + MinIO) en la VM molinos-back.
# La BD es MySQL HeatWave Always Free; sus datos de conexión vienen en /opt/molinos/db.env (cloud-init).
# Uso: sudo /opt/molinos/back-src/deploy/back/setup-back.sh
set -euo pipefail
BASE=/opt/molinos
HERE="$(cd "$(dirname "$0")" && pwd)"
if [ ! -f "$BASE/secrets.env" ]; then
  gen() { tr -dc 'A-Za-z0-9' </dev/urandom | head -c "$1"; }
  printf 'JWT_SECRET=%s\nMINIO_ROOT_USER=molinos-admin\nMINIO_ROOT_PASSWORD=%s\n' "$(gen 48)" "$(gen 32)" > "$BASE/secrets.env"
  chmod 600 "$BASE/secrets.env"
fi
# URL pública del front: se edita a mano una vez (ver deploy/README.md). Vacía = solo funciona por el proxy del front.
if [ ! -f "$BASE/front_url.env" ]; then
  printf 'FRONT_URL=\nCOOKIE_SECURE=true\n' > "$BASE/front_url.env"
fi
# smtp.env es opcional (SMTP_HOST, SMTP_PORT, SMTP_FROM, SMTP_USER, SMTP_PASS); sin él no se envían correos.
[ -f "$BASE/smtp.env" ] || : > "$BASE/smtp.env"
cat "$BASE/db.env" "$BASE/secrets.env" "$BASE/front_url.env" "$BASE/smtp.env" > "$BASE/.env"; chmod 600 "$BASE/.env"
cd "$HERE"

# Espera a que /health responda. Uso: esperar_api <segundos>. Imprime la respuesta si llega.
esperar_api() {
  local n=$(( $1 / 2 )) R
  for _ in $(seq 1 "$n"); do
    if R="$(curl -fs --max-time 3 http://127.0.0.1:3005/api/v1/health)"; then echo "$R"; return 0; fi
    sleep 2
  done
  return 1
}

# Antes de construir, guarda la versión que está corriendo como :anterior para poder volver si la nueva no arranca.
# (docker image prune -f solo borra imágenes SIN etiqueta; :anterior tiene etiqueta, así que no se toca.)
HAY_ANTERIOR=""
if docker image inspect molinos-back-api:latest >/dev/null 2>&1; then
  docker tag molinos-back-api:latest molinos-back-api:anterior && HAY_ANTERIOR=1
fi

docker compose --env-file "$BASE/.env" up -d --build
docker image prune -f >/dev/null || true

echo "[molinos] esperando a que la API responda (máx 90 s)..."
if R="$(esperar_api 90)"; then echo "[molinos] backend listo: $R"; exit 0; fi

echo "[molinos] ERROR: la API nueva no respondió en 90 s." >&2
docker compose --env-file "$BASE/.env" logs --tail 60 api >&2 || true
if [ -n "$HAY_ANTERIOR" ]; then
  echo "[molinos] Volviendo a la versión anterior (molinos-back-api:anterior)..." >&2
  docker tag molinos-back-api:anterior molinos-back-api:latest
  docker compose --env-file "$BASE/.env" up -d --no-build --force-recreate api
  if R="$(esperar_api 60)"; then echo "[molinos] API restaurada en la versión anterior: $R" >&2
  else echo "[molinos] La versión anterior tampoco responde: revisa los logs de arriba." >&2; fi
else
  echo "[molinos] No había versión anterior a la que volver (primer despliegue)." >&2
fi
# Siempre falla: el pipeline debe marcarlo en rojo aunque la API haya quedado arriba en la versión anterior.
exit 1
