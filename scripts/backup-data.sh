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

# Nunca deixa o .tmp parcial para trás se algo falhar no meio do caminho.
limpar_parcial() {
  if [ -n "${PARCIAL:-}" ] && [ -e "$PARCIAL" ]; then
    rm -f -- "$PARCIAL"
  fi
}
trap limpar_parcial EXIT

# Exclui temporários/locks órfãos (e o tailscale, que não pertence ao app):
# não precisam voltar num restore.
#
# O coletor anexa em messages.jsonl enquanto o backup roda: o tar retorna 1
# ("file changed as we read it"). Aceitamos 0 e 1; qualquer outro código falha.
set +e
tar -czf "$PARCIAL" -C "$(dirname "$(cd "$ORIGEM" && pwd)")" \
  --warning=no-file-changed \
  --exclude='*.tmp' --exclude='*.part' \
  --exclude='.wac-locks' --exclude='*/tailscale' --exclude='tailscale' "$BASE"
TAR_RC=$?
set -e

if [ "$TAR_RC" -eq 1 ]; then
  echo "aviso: arquivos mudaram durante o backup; cópia gerada mesmo assim: $DESTINO/$NOME" >&2
elif [ "$TAR_RC" -ne 0 ]; then
  echo "erro: tar falhou com código $TAR_RC" >&2
  exit "$TAR_RC"
fi

mv "$PARCIAL" "$DESTINO/$NOME"
PARCIAL=""

# Retenção: mantém só as MAX_COPIAS mais recentes (arquivos backup-*.tar.gz).
ls -1t "$DESTINO"/backup-*.tar.gz 2>/dev/null | tail -n +"$((MAX_COPIAS + 1))" | while read -r velho; do
  rm -f -- "$velho"
done

# Remove temporários órfãos de execuções anteriores (não contam como cópia).
rm -f -- "$DESTINO"/.backup-*.tar.gz.tmp

echo "backup: $DESTINO/$NOME"
