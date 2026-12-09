#!/bin/sh
# One backup: database (custom format, compressed) + attachments (S3 volume), then retention and optional off-site copy.
# Manual run: docker compose -f infra/docker/docker-compose.yml --env-file .env exec maintenance sh /scripts/backup.sh
set -eu
stamp=$(date +%Y%m%d-%H%M%S)
dir="/backups/$stamp"
mkdir -p "$dir"
pg_dump -Fc -Z 6 -f "$dir/erp.dump"
pg_restore -l "$dir/erp.dump" > /dev/null                       # the dump is readable
tar -czf "$dir/attachments.tar.gz" -C /s3data .
( cd "$dir" && sha256sum erp.dump attachments.tar.gz > SHA256SUMS )
echo "$(date -Iseconds) respaldo $stamp: base $(du -h "$dir/erp.dump" | cut -f1), adjuntos $(du -h "$dir/attachments.tar.gz" | cut -f1)"
# retention
find /backups -mindepth 1 -maxdepth 1 -type d -name '20*' -mtime +"${BACKUP_KEEP_DAYS:-14}" -exec rm -rf {} +
# off-site copy (e.g. rclone copy /backups remote:erp-backups); a failure is logged, the local backup stays
if [ -n "${BACKUP_OFFSITE_CMD:-}" ]; then
  sh -c "$BACKUP_OFFSITE_CMD" && echo "$(date -Iseconds) copia externa realizada" || echo "$(date -Iseconds) ERROR en la copia externa"
fi
