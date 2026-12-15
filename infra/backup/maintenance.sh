#!/bin/sh
# Runs inside the "maintenance" container (postgres image: same pg_dump version as the server).
# Every day at BACKUP_HOUR (company time zone in TZ): partitions for the coming months, then a backup.
set -u
mkdir -p /backups
echo "Mantenimiento: respaldo diario a las ${BACKUP_HOUR}:00 (${TZ}), se conservan ${BACKUP_KEEP_DAYS} días"
last=""
while true; do
  today=$(date +%F)
  hour=$(date +%H | sed 's/^0//')
  if [ "$today" != "$last" ] && [ "${hour:-0}" -ge "$BACKUP_HOUR" ]; then
    psql -v ON_ERROR_STOP=1 -qc "select core.ensure_monthly_partitions('core.audit_log'), core.ensure_monthly_partitions('core.outbox_event')" \
      && echo "$(date -Iseconds) particiones al día" || echo "$(date -Iseconds) ERROR al crear particiones"
    sh /scripts/backup.sh && last="$today"
  fi
  # "Respaldar ahora" from Configuración → Sistema y respaldos
  pending=$(psql -qtAc "select id from core.backup_run where status = 'pending' order by requested_at limit 1" 2>/dev/null || true)
  [ -z "$pending" ] || sh /scripts/backup.sh "$pending" || true
  sleep 30
done
