#!/usr/bin/env bash
# Backup do DATA_DIR (ou de BACKUP_ROOT) em tar.gz para DESTINO com retenção.
#
# Modo padrão: tariza o DATA_DIR (mensagens, imagens, configs da linha).
# Modo BACKUP_ROOT: tariza o diretório-raiz inteiro (ex.: /data), incluindo
#   auth/ (sessão WhatsApp), groups.config.json, lines.json etc. — o volume
#   que de fato precisa voltar num restore de produção.
#
# Uso:
#   scripts/backup-data.sh [DESTINO] [MAX_COPIAS]
# Variáveis:
#   DATA_DIR      raiz do conteúdo coletado (default: ./data)
#   BACKUP_ROOT   se definido, tariza ESTE diretório inteiro no lugar do DATA_DIR
#   BACKUP_MAX    quantidade de cópias mantidas (default: 7)
#
# Ex.: cron diário:  0 3 * * * DATA_DIR=/data/data scripts/backup-data.sh /srv/backups 7
#      volume todo: 0 3 * * * BACKUP_ROOT=/data scripts/backup-data.sh /srv/backups 7
#
# Restauração: extraia o .tar.gz e copie o conteúdo para o DATA_DIR/BACKUP_ROOT:
#   tar -xzf backup-AAAAMMDD-HHMMSS.tar.gz -C /tmp/restore
#   cp -a /tmp/restore/<nome-da-pasta>/. /novo/data/
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
ORIGEM="${BACKUP_ROOT:-$DATA_DIR}"
DESTINO="${1:-./backups}"
MAX_COPIAS="${2:-${BACKUP_MAX:-7}}"

if [ ! -d "$ORIGEM" ]; then
  echo "diretório de backup não existe: $ORIGEM" >&2
  exit 1
fi
mkdir -p "$DESTINO"

BASE="$(basename "$(cd "$ORIGEM" && pwd)")"
STAMP="$(date +%Y%m%d-%H%M%S)"
NOME="backup-${STAMP}.tar.gz"
PARCIAL="$DESTINO/.$NOME.tmp"

# Exclui temporários/locks órfãos (e o tailscale, que não pertence ao app):
# não precisam voltar num restore.
tar -czf "$PARCIAL" -C "$(dirname "$(cd "$ORIGEM" && pwd)")" \
  --exclude='*.tmp' --exclude='*.part' \
  --exclude='.wac-locks' --exclude='*/tailscale' --exclude='tailscale' "$BASE"
mv "$PARCIAL" "$DESTINO/$NOME"

# Retenção: mantém só as MAX_COPIAS mais recentes.
ls -1t "$DESTINO"/backup-*.tar.gz 2>/dev/null | tail -n +"$((MAX_COPIAS + 1))" | while read -r velho; do
  rm -f -- "$velho"
done

echo "backup: $DESTINO/$NOME"
