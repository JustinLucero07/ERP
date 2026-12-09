#!/usr/bin/env bash
# Updates an installation: backup → new code → images → migrations → restart. Run from the repository: sudo ./update.sh
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || { echo "No hay .env: ejecute primero ./install.sh"; exit 1; }
set -a; . ./.env; set +a
DC="docker compose -f infra/docker/docker-compose.yml --env-file .env"
# waits up to 5 minutes for the API and the web app to report healthy
wait_healthy() {
  for _ in $(seq 1 60); do
    api=$(docker inspect -f '{{.State.Health.Status}}' "$($DC ps -q api)" 2>/dev/null || echo none)
    web=$(docker inspect -f '{{.State.Health.Status}}' "$($DC ps -q web)" 2>/dev/null || echo none)
    [ "$api" = healthy ] && [ "$web" = healthy ] && return 0
    sleep 5
  done
  return 1
}
echo "==> Respaldo previo"
$DC exec -T maintenance sh /scripts/backup.sh
if [ -d .git ] && [ "${1:-}" != "--no-pull" ]; then echo "==> Descargando la versión nueva"; git pull --ff-only; fi
echo "==> Construyendo las imágenes"
docker build --target server -t "erp-server:${ERP_VERSION}" .
docker build --target web -t "erp-web:${ERP_VERSION}" .
echo "==> Migrando y reiniciando"
$DC run --rm migrate
$DC up -d
wait_healthy || { $DC ps; $DC logs --tail 60 api web; exit 1; }
docker image prune -f >/dev/null
echo "Actualización completa: $PUBLIC_URL"
