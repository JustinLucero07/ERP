#!/usr/bin/env bash
# Installs the AI server of the ERP assistant on a clean VPS (Ubuntu/Debian), e.g. a Hostinger KVM 2.
#   sudo ./install-ai.sh --domain ia.miempresa.com
# Then, on the ERP server, put the three values it prints into .env and run: sudo ./update.sh (or docker compose up -d).
set -euo pipefail
cd "$(dirname "$0")"
DOMAIN="" MODEL="qwen3.5:4b" EMBED="qwen3-embedding:0.6b"
while [ $# -gt 0 ]; do
  case "$1" in
    --domain) DOMAIN="$2"; shift 2 ;;
    --model) MODEL="$2"; shift 2 ;;
    --embed-model) EMBED="$2"; shift 2 ;;
    -h|--help) sed -n '2,5p' "$0"; exit 0 ;;
    *) echo "Opción desconocida: $1" >&2; exit 1 ;;
  esac
done
say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
die() { printf '\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
[ -n "$DOMAIN" ] || die "Indique el dominio del servidor de IA con --domain (registro DNS A apuntando a este servidor)"

if ! command -v docker >/dev/null; then
  [ "$(id -u)" = 0 ] || die "Ejecute con sudo para instalar Docker"
  say "Instalando Docker"
  curl -fsSL https://get.docker.com | sh
fi
mem=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
[ "$mem" -ge 7000 ] || echo "Aviso: el servidor tiene ${mem} MB de RAM; para ${MODEL} se recomiendan 8 GB."

if [ ! -f .env ]; then
  umask 077
  printf 'AI_DOMAIN=%s\nAI_TOKEN=%s\n' "$DOMAIN" "$(openssl rand -hex 32)" > .env
  umask 022
fi
set -a; . ./.env; set +a
DC="docker compose --env-file .env"

say "Levantando Ollama y el proxy HTTPS"
$DC up -d
for i in $(seq 1 60); do $DC exec -T ollama ollama list >/dev/null 2>&1 && break; sleep 2; done
say "Descargando $MODEL y $EMBED (unos 4 GB)"
$DC exec -T ollama ollama pull "$MODEL"
$DC exec -T ollama ollama pull "$EMBED"
say "Probando el modelo"
$DC exec -T ollama ollama run "$MODEL" "Responde solo: listo" --think=false 2>/dev/null | head -1 || true

say "Servidor de IA listo. En el servidor del ERP, agregue a .env y reinicie (sudo ./update.sh):"
echo "  AI_PROVIDER=ollama"
echo "  AI_BASE_URL=https://${AI_DOMAIN}"
echo "  AI_API_KEY=${AI_TOKEN}"
echo "  AI_MODEL=${MODEL}"
echo "  AI_EMBED_MODEL=${EMBED}"
echo
echo "Cortafuegos recomendado: sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable"
