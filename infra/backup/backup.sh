#!/bin/sh
# One backup: database (custom format, compressed) + attachments (S3 volume), then retention and optional off-site copy.
# Manual run: docker compose -f infra/docker/docker-compose.yml --env-file .env exec maintenance sh /scripts/backup.sh
# Optional argument: id of a row of core.backup_run requested from the system screen ("Respaldar ahora").
set -eu
stamp=$(date +%Y%m%d-%H%M%S)
dir="/backups/$stamp"
# the log in core.backup_run is best effort: a backup never fails because of it (e.g. before the migration exists)
q() { psql -qtAc "$1" 2>/dev/null || true; }
run_id="${1:-}"
if [ -n "$run_id" ]; then q "update core.backup_run set status = 'running', started_at = now(), name = '$stamp' where id = '$run_id'" > /dev/null
else run_id=$(q "insert into core.backup_run (status, started_at, name) values ('running', now(), '$stamp') returning id" | head -n1); fi
ok=0
finish() { [ "$ok" = 1 ] || q "update core.backup_run set status = 'error', finished_at = now(), message = 'El respaldo falló: revise los registros del contenedor maintenance' where id = '$run_id'" > /dev/null; }
trap finish EXIT
mkdir -p "$dir"
pg_dump -Fc -Z 6 -f "$dir/erp.dump"
pg_restore -l "$dir/erp.dump" > /dev/null                       # the dump is readable
tar -czf "$dir/attachments.tar.gz" -C /s3data .
( cd "$dir" && sha256sum erp.dump attachments.tar.gz > SHA256SUMS )
echo "$(date -Iseconds) respaldo $stamp: base $(du -h "$dir/erp.dump" | cut -f1), adjuntos $(du -h "$dir/attachments.tar.gz" | cut -f1)"
ok=1
[ -z "$run_id" ] || q "update core.backup_run set status = 'ok', finished_at = now(), db_bytes = $(stat -c %s "$dir/erp.dump"), files_bytes = $(stat -c %s "$dir/attachments.tar.gz") where id = '$run_id'" > /dev/null
# retention
find /backups -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"${BACKUP_KEEP_DAYS:-14}" -exec rm -rf {} +
# off-site copy (e.g. rclone copy /backups remote:erp-backups); a failure is logged, the local backup stays
if [ -n "${BACKUP_OFFSITE_CMD:-}" ]; then
  sh -c "$BACKUP_OFFSITE_CMD" && echo "$(date -Iseconds) copia externa realizada" || echo "$(date -Iseconds) ERROR en la copia externa"
fi
