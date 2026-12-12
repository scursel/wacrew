/**
 * Recorte do histórico pedido por `ler_mensagens`.
 *
 * - Sem `desde`: as `limite` mais recentes (default 50 quando nenhum filtro é dado).
 * - Com `desde`: as `limite` primeiras a partir de `desde` (ordem cronológica), pra
 *   paginar. `desde` é inclusivo, então o lote nunca termina no meio de um grupo de
 *   msgs com o mesmo timestamp: esse grupo inteiro entra, e o próximo `desde` é o
 *   último timestamp + 1 ms (estritamente depois). Assim a paginação sempre avança e
 *   nada se perde nem se repete. Por isso o lote pode passar de `limite` em um caso.
 *   Sem `limite`, traz tudo do período.
 *
 * `truncado` é true sempre que sobraram mensagens fora do recorte.
 */
export function recortarMensagens<T extends { timestamp: string }>(
  msgs: T[],
  opts: { desde?: string; limite?: number },
): { msgs: T[]; truncado: boolean; total_periodo: number } {
  const periodo = opts.desde ? msgs.filter((m) => m.timestamp >= (opts.desde as string)) : msgs;
  const teto = opts.limite ?? (opts.desde ? undefined : 50);
  if (teto === undefined || periodo.length <= teto) {
    return { msgs: periodo, truncado: false, total_periodo: periodo.length };
  }
  if (!opts.desde) {
    return { msgs: periodo.slice(-teto), truncado: true, total_periodo: periodo.length };
  }
  let fim = teto;
  const ultimoTs = periodo[teto - 1].timestamp;
  // Não corta um grupo de mesmo timestamp no meio: inclui o grupo inteiro.
  while (fim < periodo.length && periodo[fim].timestamp === ultimoTs) fim++;
  return { msgs: periodo.slice(0, fim), truncado: true, total_periodo: periodo.length };
}

/**
 * Campos extras da resposta de `ler_mensagens` quando o recorte truncou.
 * `proximo_desde` (só com `desde`) é o valor pra continuar a paginação sem repetir.
 */
export function continuacaoDoRecorte(
  recorte: { msgs: { timestamp: string }[]; truncado: boolean; total_periodo: number },
  opts: { desde?: string; totalGrupo: number },
): { truncado?: true; nota?: string; proximo_desde?: string } {
  if (!recorte.truncado) return {};
  const ultima = recorte.msgs[recorte.msgs.length - 1];
  if (!opts.desde) {
    return {
      truncado: true,
      nota: `mostrando as ${recorte.msgs.length} mais recentes de ${opts.totalGrupo}; passe limite/desde p/ mais`,
    };
  }
  // Próximo ms: `desde` é inclusivo, então sem isso o último lote voltaria de novo.
  const proximo = new Date(Date.parse(ultima.timestamp) + 1).toISOString();
  return {
    truncado: true,
    nota: `mostrando ${recorte.msgs.length} de ${recorte.total_periodo} a partir de ${opts.desde}; para continuar, chame de novo com desde=${proximo}`,
    proximo_desde: proximo,
  };
}
