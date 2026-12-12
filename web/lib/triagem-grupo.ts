/**
 * Recorte do estado de triagem para um chat: cada chave Record<slug, T> vira só
 * o valor daquele chat (ausente = null); `sinaisIgnorados` ("slug|tipo") vira
 * { tipo: ISO }. `slugs` é a conversa e seus irmãos de DM partida (telefone ×
 * LID) em ordem de prioridade: o primeiro com valor vence — `autonomo`,
 * `alertar` e afins podem ter sido gravados no slug irmão.
 */
export function triagemDoGrupo(state: Record<string, unknown>, slugs: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [chave, valor] of Object.entries(state)) {
    if (chave === 'sinaisIgnorados' && valor && typeof valor === 'object') {
      const sinais: Record<string, string> = {};
      for (const slug of slugs) {
        const prefixo = `${slug}|`;
        for (const [k, ts] of Object.entries(valor as Record<string, string>)) {
          if (!k.startsWith(prefixo)) continue;
          const tipo = k.slice(prefixo.length);
          if (!(tipo in sinais)) sinais[tipo] = ts;
        }
      }
      out[chave] = Object.keys(sinais).length > 0 ? sinais : null;
    } else if (valor && typeof valor === 'object') {
      const achou = slugs.find((s) => Object.hasOwn(valor, s));
      out[chave] = achou ? (valor as Record<string, unknown>)[achou] : null;
    } else {
      out[chave] = valor ?? null;
    }
  }
  return out;
}
