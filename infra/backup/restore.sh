#!/bin/sh
# Restores a backup taken by backup.sh. Run on the host from the repository root:
#   ./infra/backup/restore.sh backups/20261209-030000
# It stops the applications, replaces the database and the attachments, migrates and starts again.
set -eu
src="${1:-}"
[ -n "$src" ] && [ -f "$src/erp.dump" ] || { echo "Uso: $0 backups/AAAAMMDD-HHMMSS"; exit 1; }
( cd "$src" && sha256sum -c SHA256SUMS ) || { echo "El respaldo está dañado (SHA256 no coincide)"; exit 1; }
DC="docker compose -f infra/docker/docker-compose.yml --env-file .env"
printf 'Se reemplazarán TODOS los datos actuales por los del respaldo %s. Escriba RESTAURAR para continuar: ' "$src"
read -r answer
[ "$answer" = "RESTAURAR" ] || { echo "Cancelado"; exit 1; }
$DC stop caddy web api worker
abs=$(cd "$src" && pwd)
$DC run --rm -v "$abs:/restore:ro" --entrypoint sh maintenance -c \
  'pg_restore --clean --if-exists --no-owner --role=erp -d erp /restore/erp.dump'
$DC stop seaweedfs
docker run --rm -v erp_s3data:/data -v "$abs:/restore:ro" alpine sh -c 'rm -rf /data/* && tar -xzf /restore/attachments.tar.gz -C /data'
# migrate brings an older backup up to the installed version
$DC up -d
echo "Restauración completa desde $src"
