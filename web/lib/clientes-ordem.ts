/** Ordenação pura dos cards de /clientes — sem `node:*`, usável por Client Components. */

export interface Ordenavel {
  slug: string;
  aguardando: boolean;
  waitingMs: number;
  ultimaTimestamp: string | null;
  silenciado: boolean;
  temMsgNova?: boolean;
  ultimaEsperaEm?: string | null;
}

/**
 * Ordena os cards para a grade e o Kanban:
 *   1. silenciados por último;
 *   2. quem aguarda antes de em dia;
 *   3. entre aguardando: temMsgNova primeiro, depois pela última msg desc, desempate por waitingMs;
 *   4. em dia por ultimaTimestamp desc.
 */
export function ordenarCards<T extends Ordenavel>(cards: T[]): T[] {
  const ts = (c: T) => (c.ultimaTimestamp ? new Date(c.ultimaTimestamp).getTime() : 0);
  const ultimaMsg = (c: T) => Date.parse(c.ultimaEsperaEm ?? c.ultimaTimestamp ?? '') || 0;
  return [...cards].sort((a, b) => {
    if (a.silenciado !== b.silenciado) return a.silenciado ? 1 : -1;
    if (a.aguardando !== b.aguardando) return a.aguardando ? -1 : 1;
    if (a.aguardando && b.aguardando) {
      const aNova = Boolean(a.temMsgNova);
      const bNova = Boolean(b.temMsgNova);
      if (aNova !== bNova) return aNova ? -1 : 1;
      if (aNova && bNova) {
        const diff = ultimaMsg(b) - ultimaMsg(a);
        if (diff !== 0) return diff;
      }
      return b.waitingMs - a.waitingMs;
    }
    return ts(b) - ts(a);
  });
}
