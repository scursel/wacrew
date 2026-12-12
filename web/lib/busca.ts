/**
 * Busca das listas do painel (grupos, pessoas, conversas, contatos): sem acento e sem
 * caixa, por trecho em qualquer lugar do texto. Puro, para a tela importar direto.
 */

export function normalizarBusca(s: string): string {
  return s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Consulta vazia casa com tudo; com vários textos, basta um conter o trecho. */
export function casaBusca(textos: string | string[], consulta: string): boolean {
  const q = normalizarBusca(consulta.trim());
  if (!q) return true;
  const lista = Array.isArray(textos) ? textos : [textos];
  return lista.some((t) => normalizarBusca(t).includes(q));
}

/**
 * Busca textual do MCP (`buscar`): casa `termo` sem acento nem caixa no texto
 * ou na transcrição da mensagem. Termo vazio ou só espaços nunca casa.
 */
export function casaMensagemBusca(
  msg: { text: string; transcript?: string | null },
  termo: string,
): boolean {
  const alvo = normalizarBusca(termo.trim());
  if (!alvo) return false;
  return (
    normalizarBusca(msg.text).includes(alvo) ||
    (msg.transcript ? normalizarBusca(msg.transcript).includes(alvo) : false)
  );
}

/** Filtra itens por `consulta` (sem acento nem caixa) sobre os textos que `textoDe` devolve. */
export function filtrarPorBusca<T>(itens: T[], consulta: string, textoDe: (item: T) => string): T[] {
  return itens.filter((item) => casaBusca(textoDe(item), consulta));
}
