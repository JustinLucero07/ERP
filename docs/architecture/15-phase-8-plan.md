# 15 — Plan de la Fase 8 (Despliegue)

> **Estado:** entregada, pendiente de revisión. La instalación completa con `install.sh` en un VPS limpio queda por validar en un servidor real (ver el informe de entrega).

## Objetivo
Criterio de aceptación de la especificación: **el sistema se instala en un VPS limpio con un solo comando siguiendo el manual.**

## Qué se entrega
| Pieza | Contenido |
|---|---|
| `Dockerfile` (raíz) | Una sola receta multi-etapa: compila el monorepo una vez y produce dos imágenes: `erp-server` (API, worker y herramientas de línea de comandos: migraciones, primer administrador, datos demo) y `erp-web` (Next.js en modo *standalone*). Usuario sin privilegios, sin dependencias de desarrollo. |
| `infra/docker/docker-compose.yml` | Producción: Postgres 18, Valkey 8, SeaweedFS (S3) 4.55, Gotenberg 8, `migrate` (se ejecuta una vez y termina), API, worker, web, **Caddy** (HTTPS automático con Let's Encrypt) y `maintenance` (respaldos + particiones). Solo Caddy expone puertos; todo lo demás está en una red interna. Versiones fijas, reinicio automático, *healthchecks*, límites de logs. |
| `install.sh` | **El comando único.** En un VPS Ubuntu/Debian limpio: instala Docker si falta, genera `.env` con secretos aleatorios (contraseñas de base de datos, JWT, clave de cifrado, S3), pide dominio y correo del administrador, construye, migra, crea el administrador general (contraseña aleatoria mostrada una vez) y levanta todo. Idempotente: si ya está instalado, no pisa los secretos. Opción `--demo` para cargar los datos de demostración. |
| `update.sh` | Respaldo previo → `git pull` → reconstruir → migrar → reiniciar, sin perder datos. |
| Respaldos | Diarios a la hora configurada: base de datos (`pg_dump` comprimido) y archivos adjuntos (volumen S3), con retención por días y copia opcional fuera del servidor (cualquier comando, p. ej. `rclone`). `infra/backup/restore.sh` restaura un respaldo elegido. El mismo contenedor crea a diario las particiones mensuales de auditoría y eventos. |
| `create-admin` (CLI) | Crea el tenant y el administrador general en una instalación vacía (sin datos demo); luego se usa el asistente de nueva empresa. |
| Manuales | `docs/manual/instalacion.md` (requisitos, instalación, DNS y HTTPS, correo, SRI, respaldos y restauración, actualización, monitoreo, seguridad, solución de problemas) y `docs/manual/usuario/` (un manual por módulo, orientado a tareas). |

## Decisiones
| Tema | Decisión | Motivo |
|---|---|---|
| Proxy y HTTPS | Caddy | Certificados automáticos y renovación sin cron ni certbot; configuración de 10 líneas. Sin dominio se sirve por HTTP en la IP (pruebas). |
| Imágenes | Se construyen en el propio servidor desde el repositorio | No depende de un registro de imágenes; reproducible con `pnpm-lock.yaml`. Con un registro (GHCR) el mismo Dockerfile sirve. |
| Migraciones | Servicio `migrate` que corre antes de la API (`service_completed_successfully`) | Ninguna versión nueva arranca con un esquema viejo. |
| Secretos | `.env` con permisos 600, generado con `openssl rand` | Nada sensible en el repositorio ni en las imágenes. |
| Escalado | Un solo nodo; la API y el worker escalan con `docker compose up --scale worker=N` (el worker ya es seguro con varias réplicas) | Suficiente para pymes; base de datos administrada y S3 externo se configuran solo con variables. |
