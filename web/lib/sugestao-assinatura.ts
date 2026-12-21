import { createHash } from "node:crypto";

export interface EntradaAssinatura {
  groupMemory: string;
  sharedMemory: string;
  resumos: ReadonlyArray<{ em: string; texto: string }>;
  /** Ids das mensagens até o alvo (inclusive), em ordem. */
  ids: ReadonlyArray<string>;
}

/**
 * Assinatura do contexto que invalida a sugestão cacheada: hash do CONTEÚDO
 * (memória, resumos, ids), não do comprimento — editar a memória mantendo o
 * mesmo tamanho muda a resposta e tem de invalidar.
 */
export function assinaturaSugestao({ groupMemory, sharedMemory, resumos, ids }: EntradaAssinatura): string {
  const h = createHash("sha256");
  h.update(groupMemory);
  h.update("\0");
  h.update(sharedMemory);
  for (const r of resumos) {
    h.update("\0");
    h.update(r.em);
    h.update("\0");
    h.update(r.texto);
  }
  h.update("\0ids\0");
  h.update(ids.join(","));
  return h.digest("hex");
}
