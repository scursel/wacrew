#!/usr/bin/env bash
# Backup do DATA_DIR: tar.gz para DESTINO com retenção das N cópias mais novas.
#
# Uso:
#   scripts/backup-data.sh [DESTINO] [MAX_COPIAS]
# Variáveis:
#   DATA_DIR      raiz do conteúdo coletado (default: ./data ou env DATA_DIR)
#   BACKUP_MAX    quantidade de cópias mantidas (default: 7)
#
# Ex.: cron diário:  0 3 * * * DATA_DIR=/srv/wacrew/data scripts/backup-data.sh /srv/backups 7
#
# Restauração: extraia o .tar.gz num DATA_DIR vazio:
#   tar -xzf backup-AAAAMMDD-HHMMSS.tar.gz -C /novo/data
set -euo pipefail

DATA_DIR="${DATA_DIR:-./data}"
DESTINO="${1:-./backups}"
MAX_COPIAS="${2:-${BACKUP_MAX:-7}}"

if [ ! -d "$DATA_DIR" ]; then
  echo "DATA_DIR não existe: $DATA_DIR" >&2
  exit 1
fi
mkdir -p "$DESTINO"

BASE="$(basename "$(cd "$DATA_DIR" && pwd)")"
STAMP="$(date +%Y%m%d-%H%M%S)"
NOME="backup-${STAMP}.tar.gz"
PARCIAL="$DESTINO/.$NOME.tmp"

# Exclui temporários/locks órfãos: não precisam voltar num restore.
tar -czf "$PARCIAL" -C "$(dirname "$(cd "$DATA_DIR" && pwd)")" \
  --exclude='*.tmp' --exclude='*.part' --exclude='.wac-locks' "$BASE"
mv "$PARCIAL" "$DESTINO/$NOME"

# Retenção: mantém só as MAX_COPIAS mais recentes.
ls -1t "$DESTINO"/backup-*.tar.gz 2>/dev/null | tail -n +"$((MAX_COPIAS + 1))" | while read -r velho; do
  rm -f -- "$velho"
done

echo "backup: $DESTINO/$NOME"
