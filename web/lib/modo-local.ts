/**
 * Dica para o agente quando o MCP roda em modo local (sem painel na nuvem) e a pasta
 * de dados está vazia. Sem isso, `listar_grupos` e `caixa_de_entrada` devolvem vazio
 * e parecem "nenhum chat", quando o problema é configuração.
 *
 * Função pura: quem chama decide `nuvemConfigurada` (cloudEnabled()) e conta os chats.
 * Retorna null quando não há o que avisar (painel configurado ou já há chats).
 */
export function notaModoLocal(opts: {
  nuvemConfigurada: boolean;
  chats: number;
  dataDir: string;
}): string | null {
  if (opts.nuvemConfigurada || opts.chats > 0) return null;
  return (
    `MCP em modo local, lendo ${opts.dataDir}, e essa pasta está vazia (nenhum chat coletado). ` +
    "Isso pode ser configuração, não caixa tranquila: para ver os chats de um painel, " +
    "configure WAC_CLOUD_URL, WAC_CLOUD_USER e WAC_CLOUD_PASS (ver README: https://github.com/sumioshi/wacrew#readme)."
  );
}
