#!/bin/sh
# Healthcheck do container: painel no ar + coletor da linha PADRÃO respondendo
# na porta DELA (do .linhas.json, quando o registro existe) — não na porta fixa
# do ambiente, que só vale para a instalação de 1 linha.
PORTA_PAINEL="${PORT:-3000}"
curl -fsS -o /dev/null "http://localhost:${PORTA_PAINEL}/login" || exit 1

PORTA_COLETOR=$(node -e '
try {
  const fs = require("fs");
  const base = process.env.WAC_DATA_DIR || process.env.DATA_DIR || "/data/data";
  const reg = JSON.parse(fs.readFileSync(base + "/.linhas.json", "utf8"));
  const padrao = (reg.linhas || []).find((l) => l && l.padrao === true && l.ativa !== false);
  process.stdout.write(String((padrao && padrao.controlPort) || process.env.WAC_CONTROL_PORT || process.env.CONTROL_PORT || 4310));
} catch {
  process.stdout.write(String(process.env.WAC_CONTROL_PORT || process.env.CONTROL_PORT || 4310));
}
' 2>/dev/null)
curl -fsS -o /dev/null "http://127.0.0.1:${PORTA_COLETOR:-4310}/health"
