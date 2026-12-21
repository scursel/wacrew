#!/bin/sh
# Sobe o Tailscale (se TS_AUTHKEY estiver setada) e depois coletor + painel.
# Em ambientes sem /dev/net/tun, com userspace networking, o painel
# é exposto na tailnet via `tailscale serve` — SÓ na rede privada, sem domínio
# público. Sem TS_AUTHKEY, segue sem Tailscale (ex.: só com domínio + Basic Auth).

# Volume /data pode vir de um volume antigo criado como root: garante dono do
# usuário da aplicação antes de descer privilégio.
mkdir -p /data /data/tailscale /var/run/tailscale
chown -R wacrew:wacrew /data 2>/dev/null || true

if [ -n "$TS_AUTHKEY" ]; then
  mkdir -p /data/tailscale /var/run/tailscale
  echo "[ts] iniciando tailscaled (userspace)..."
  tailscaled \
    --tun=userspace-networking \
    --statedir=/data/tailscale \
    --socket=/var/run/tailscale/tailscaled.sock &
  sleep 3
  echo "[ts] autenticando na tailnet (hostname=wa-painel)..."
  tailscale --socket=/var/run/tailscale/tailscaled.sock up \
    --authkey="$TS_AUTHKEY" --hostname=wa-painel --accept-dns=false \
    || echo "[ts] AVISO: 'up' falhou (key inválida/expirada?)."
  echo "[ts] expondo o painel (porta ${PORT:-3000}) na tailnet via HTTPS..."
  tailscale --socket=/var/run/tailscale/tailscaled.sock serve --bg "${PORT:-3000}" \
    || echo "[ts] AVISO: 'serve' falhou — habilite HTTPS Certificates + MagicDNS na tailnet."
  tailscale --socket=/var/run/tailscale/tailscaled.sock status 2>&1 | head -5 || true
fi

# Desce para o usuário dedicado (o tailscaled já iniciado como root continua
# vivo; o supervisor e seus filhos não rodam como root).
exec gosu wacrew node scripts/supervisor.mjs
