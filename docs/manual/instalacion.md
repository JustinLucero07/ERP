# Manual de instalación y operación

Para quien instala y mantiene el servidor. Al final de la instalación el sistema queda funcionando con HTTPS, respaldos
diarios y un administrador general listo para crear la primera empresa.

## 1. Requisitos

| | Mínimo | Recomendado |
|---|---|---|
| Servidor | VPS con Ubuntu 22.04/24.04 o Debian 12, acceso `sudo` | — |
| Memoria | 4 GB de RAM (compilar las imágenes usa ~3 GB) | 8 GB |
| Procesador | 2 vCPU | 4 vCPU |
| Disco | 40 GB SSD | 100 GB + espacio para respaldos |
| Red | Puertos 80 y 443 abiertos hacia Internet | — |
| Dominio | Opcional: sin dominio funciona por HTTP en la IP (solo para pruebas) | Un subdominio (p. ej. `erp.miempresa.com`) apuntando a la IP del servidor |

Para el **dominio**: cree un registro DNS tipo **A** con el nombre elegido y la IP pública del servidor **antes** de instalar.
El certificado HTTPS se obtiene solo (Let's Encrypt) cuando el dominio ya apunta al servidor.

## 2. Instalación (un solo comando)

```bash
git clone <URL-del-repositorio> erp && cd erp
sudo ./install.sh --domain erp.miempresa.com --email admin@miempresa.com
```

Qué hace, en orden:

1. Instala Docker si falta (script oficial `get.docker.com`).
2. Genera `.env` con **secretos aleatorios** (contraseñas de base de datos, Valkey y S3, clave de sesiones, clave de cifrado de
   las firmas electrónicas). Permisos 600: solo `root` lo lee.
3. Construye las imágenes `erp-server` (API, worker y herramientas) y `erp-web` desde el código (unos minutos la primera vez).
4. Levanta la base de datos, aplica las migraciones y arranca la API, el worker, la web, el proxy HTTPS y el servicio de respaldos.
5. Crea el **administrador general** con una contraseña aleatoria que muestra **una sola vez**: anótela y cámbiela al ingresar.

Al terminar, abra la dirección mostrada, ingrese y pulse **Configurar con el asistente** para crear la primera empresa (tipo de
negocio, módulos, plan de cuentas y datos de ejemplo opcionales).

Opciones:

| Opción | Uso |
|---|---|
| `--domain` | Dominio con HTTPS automático. Sin él, HTTP en la IP del servidor. |
| `--email` | Correo del administrador general y del aviso de Let's Encrypt. |
| `--demo` | Carga las empresas de demostración (fábrica, fumigadora, óptica, inmobiliaria). Los usuarios demo usan la clave `Demo12345`: **no la use en un servidor real**. Las facturas demo no se autorizan en el SRI real (su firma es autofirmada). |
| `--http-port`, `--https-port` | Puertos distintos de 80/443 (si otro servicio los ocupa). |
| `--yes` | Sin preguntas (para automatizar). |

El instalador se puede volver a ejecutar sin riesgo: conserva `.env` y sus secretos, reconstruye y arranca lo que falte.

### Probar primero en una computadora

En Linux (o Windows con WSL2 / macOS con Docker Desktop), sin dominio ni preguntas:

```bash
sudo ./install.sh --local --demo
```

Queda en `http://localhost:8080` con las empresas de demostración. Para borrarlo todo después:
`sudo docker compose -f infra/docker/docker-compose.yml --env-file .env down -v && sudo rm -rf .env secrets backups`.

## 3. Qué queda corriendo

| Servicio | Función |
|---|---|
| `caddy` | Proxy y HTTPS (único servicio con puertos publicados). `/api/*` va a la API; el resto, a la web. |
| `web` | Aplicación web (Next.js). |
| `api` | API REST (documentación en `https://SU-DOMINIO/api/v1/docs`). |
| `worker` | Eventos asíncronos, envío al SRI, correos, webhooks y reportes programados. |
| `postgres` | Base de datos (PostgreSQL 18). La aplicación se conecta con un rol sujeto a seguridad por filas. |
| `valkey` | Colas de trabajos. |
| `seaweedfs` | Almacenamiento de adjuntos compatible con S3. |
| `gotenberg` | Generación de PDF (RIDE, impresiones, reportes). |
| `maintenance` | Respaldos diarios y particiones mensuales de auditoría y eventos. |
| `migrate` | Aplica migraciones y termina (se ejecuta en cada arranque y actualización). |

Comandos útiles (desde la carpeta del repositorio):

```bash
alias erp='sudo docker compose -f infra/docker/docker-compose.yml --env-file .env'
erp ps                       # estado de los servicios
erp logs -f api worker       # registros en vivo
erp restart worker           # reiniciar un servicio
```

## 4. Configuración posterior (`.env`)

Edite `.env` y aplique con `erp up -d`.

| Variable | Para qué |
|---|---|
| `SMTP_URL`, `MAIL_FROM` | Correo saliente: facturas electrónicas a clientes, reportes programados, notificaciones. Ejemplo: `smtps://usuario:clave@smtp.proveedor.com:465`. Sin `SMTP_URL` los correos solo se registran en los logs. |
| `SRI_SOFTWARE_PROVIDER_RUC` | RUC de quien ofrece esta instalación como servicio de facturación a otras empresas. Desde 2026 (Res. NAC-DGERCGC26-00000027) va en cada comprobante como "RUC Proveedor". Déjelo vacío si la empresa usa el sistema como propio. Cada empresa puede cambiarlo en **Firma y parámetros**. |
| `TZ`, `BACKUP_HOUR`, `BACKUP_KEEP_DAYS` | Zona horaria, hora del respaldo diario y días que se conservan. |
| `BACKUP_OFFSITE_CMD` | Copia fuera del servidor tras cada respaldo, p. ej. `rclone copy /backups remote:erp-backups` (requiere configurar rclone en el contenedor) o un `rsync` a otro servidor. |
| `MAX_UPLOAD_MB` | Tamaño máximo de adjuntos. |
| `DATABASE_POOL_MAX` | Conexiones de la API a la base (súbalo con más usuarios concurrentes). |

**Facturación electrónica (Ecuador):** no requiere configuración del servidor. Cada empresa sube su firma `.p12` y elige el
ambiente (pruebas o producción) en **Facturación electrónica → Firma y parámetros**. La firma queda cifrada con `SECRETS_KEY`.

**S3 externo** (AWS, Wasabi, Backblaze…): cambie `S3_*` y `S3_ENDPOINT` en el compose y quite el servicio `seaweedfs`.

## 5. Respaldos y restauración

- Cada día a `BACKUP_HOUR` se guarda en `backups/AAAAMMDD-HHMMSS/`: `erp.dump` (base de datos), `attachments.tar.gz`
  (adjuntos) y `SHA256SUMS`. Se conservan `BACKUP_KEEP_DAYS` días.
- Respaldo manual inmediato: `erp exec maintenance sh /scripts/backup.sh`.
- **Guarde también `.env` en un lugar seguro**: sin `SECRETS_KEY` las firmas electrónicas almacenadas no se pueden leer, y sin las
  contraseñas no se puede reconstruir la instalación.
- **Restaurar** (reemplaza todos los datos actuales; pide confirmación escribiendo `RESTAURAR`):

  ```bash
  sudo ./infra/backup/restore.sh backups/20261209-030000
  ```

  Verifica las sumas SHA-256, detiene las aplicaciones, restaura base y adjuntos, aplica migraciones y vuelve a arrancar.
- **Mudarse de servidor:** instale en el servidor nuevo con el mismo `.env` (cópielo antes de ejecutar `install.sh`), copie la
  carpeta del respaldo y restáurelo.
- Pruebe una restauración al menos cada trimestre: un respaldo que nunca se restauró no es un respaldo.

## 6. Actualizar a una versión nueva

```bash
sudo ./update.sh
```

Hace un respaldo, descarga la versión nueva (`git pull`), reconstruye las imágenes, aplica migraciones y reinicia. Si algo falla,
la versión anterior sigue en el respaldo recién hecho. Las migraciones nunca borran datos con impacto contable.

## 7. Monitoreo

- Salud: `https://SU-DOMINIO/api/v1/health/ready` responde `{"status":"ok","database":"ok"}`. Úselo en un monitor externo (UptimeRobot, Uptime Kuma…).
- Comprobantes electrónicos con error: **Facturación electrónica → Comprobantes SRI** (filtre por estado). Eventos fallidos: **Personalización → Integraciones**.
- Disco: los respaldos crecen; vigile `df -h` y ajuste `BACKUP_KEEP_DAYS`.

## 8. Seguridad

- Solo los puertos 80 y 443 están expuestos; base de datos, colas y almacenamiento no son accesibles desde Internet.
- Active un cortafuegos: `sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable`.
- Active la **verificación en dos pasos** para los administradores (en su perfil de usuario).
- Mantenga el sistema operativo al día (`sudo apt update && sudo apt upgrade`) y ejecute `./update.sh` con cada versión.
- La aplicación se conecta a la base con un rol sin privilegios y con seguridad por filas por empresa; todo cambio queda en la
  auditoría (**Configuración → Auditoría**).

## 9. Asistente IA

El asistente (botón **Asistente** o `Ctrl+J`) responde con el manual, las notas de la empresa y los datos que cada usuario
puede ver. Solo consulta: nunca modifica nada. Sin modelo conectado igual funciona, citando el manual.

**Opción A — en el mismo servidor** (necesita unos 6 GB de RAM adicionales; adecuado para pruebas o equipos grandes):

```bash
sudo ./install.sh --ai        # también sirve sobre una instalación existente
```

Agrega el servicio `ollama`, descarga `qwen3.5:4b` (respuestas) y `qwen3-embedding:0.6b` (búsqueda) y conecta el ERP.

**Opción B — servidor aparte (recomendado: Hostinger KVM 2, 2 vCPU y 8 GB)**. Cree un registro DNS (p. ej. `ia.miempresa.com`)
hacia ese servidor, copie la carpeta `infra/ai` y ejecute:

```bash
sudo ./install-ai.sh --domain ia.miempresa.com
```

Al terminar muestra cinco valores (`AI_PROVIDER`, `AI_BASE_URL`, `AI_API_KEY`, `AI_MODEL`, `AI_EMBED_MODEL`): agréguelos al
`.env` del servidor del ERP y ejecute `sudo ./update.sh`. El servidor de IA solo responde a quien tenga la clave (`AI_API_KEY`)
y usa HTTPS.

**Otro proveedor compatible con OpenAI:** `AI_PROVIDER=openai`, `AI_BASE_URL` y `AI_API_KEY` del proveedor. En ese caso las
preguntas y los datos consultados salen hacia ese proveedor: decídalo conscientemente.

Rendimiento esperado en una KVM 2: una respuesta tarda entre 5 y 20 segundos y se atiende una pregunta a la vez (las demás
esperan). El manual se indexa solo cada 6 horas; **Asistente IA → Conocimiento y modelo** muestra el estado y permite reindexar
y agregar notas propias de la empresa.

## 10. Crecer

- **Más carga en segundo plano:** `erp up -d --scale worker=3` (los workers se reparten los trabajos sin duplicarlos).
- **Base de datos administrada** (RDS, Cloud SQL…): apunte `DATABASE_URL`/`DATABASE_OWNER_URL` del compose a ella y quite `postgres`.
- Para más de un servidor de aplicación, use un balanceador delante de varias instancias de `api` y `web` con la misma base y S3.

## 11. Solución de problemas

| Síntoma | Causa probable y solución |
|---|---|
| El certificado HTTPS no se emite | El DNS aún no apunta a la IP, o el puerto 80 está cerrado. Revise `erp logs caddy`. |
| `install.sh` se detiene al compilar | Poca memoria: use un servidor de 4 GB o agregue swap (`fallocate -l 4G /swapfile && mkswap /swapfile && swapon /swapfile`). |
| La API no arranca | `erp logs migrate api`: una migración falló o falta una variable en `.env`. |
| No llegan los correos | `SMTP_URL` vacío o incorrecto; revise `erp logs worker`. |
| Facturas "firmadas" que no se autorizan | El SRI no responde: el worker reintenta solo; también se puede reenviar desde el comprobante. |
| El asistente responde «no está conectado a un modelo» | Revise `AI_PROVIDER`/`AI_BASE_URL`/`AI_API_KEY` en `.env` y que el servidor de IA responda: `curl -H "Authorization: Bearer $AI_API_KEY" $AI_BASE_URL/api/tags`. |
| No llegan los correos de recuperación de contraseña | Configure `SMTP_URL`; el enlace usa la dirección pública (`PUBLIC_URL`). |
| Olvidó la clave del administrador | Otro administrador la cambia en **Configuración → Usuarios**. Si no hay otro, cree uno nuevo: `erp run --rm -e ADMIN_EMAIL=nuevo@empresa.com -e ADMIN_PASSWORD='ClaveSegura123' api node api/dist/cli/create-admin.js`. |
