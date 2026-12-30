/** Ordenação pura dos cards de /clientes — sem `node:*`, usável por Client Components. */
import { ESPERA_PARADA_MS } from './hoje';

export interface Ordenavel {
  slug: string;
  aguardando: boolean;
  waitingMs: number;
  ultimaTimestamp: string | null;
  silenciado: boolean;
  ultimaEsperaEm?: string | null;
}

/** Espera sem mensagem nova há mais de 7 dias: a régua de "parada" da Caixa e de Hoje. */
export function esperaParada(c: Pick<Ordenavel, 'waitingMs' | 'ultimaEsperaEm'>, agoraMs: number): boolean {
  return (c.ultimaEsperaEm ? agoraMs - Date.parse(c.ultimaEsperaEm) : c.waitingMs) > ESPERA_PARADA_MS;
}

/**
 * Ordena os cards para a grade e o Kanban:
 *   1. silenciados por último;
 *   2. quem aguarda antes de em dia;
 *   3. entre aguardando: quem espera há mais tempo primeiro (mensagem nova não fura a fila), com as paradas depois;
 *   4. em dia por ultimaTimestamp desc.
 */
export function ordenarCards<T extends Ordenavel>(cards: T[], agoraMs = Date.now()): T[] {
  const ts = (c: T) => (c.ultimaTimestamp ? new Date(c.ultimaTimestamp).getTime() : 0);
  return [...cards].sort((a, b) => {
    if (a.silenciado !== b.silenciado) return a.silenciado ? 1 : -1;
    if (a.aguardando !== b.aguardando) return a.aguardando ? -1 : 1;
    if (a.aguardando) {
      return Number(esperaParada(a, agoraMs)) - Number(esperaParada(b, agoraMs)) || b.waitingMs - a.waitingMs;
    }
    return ts(b) - ts(a);
  });
}
