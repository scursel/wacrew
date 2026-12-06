import { slugify } from './slug';

/**
 * Pasta do histórico pra `reagir`: usa o slug canônico devolvido por
 * `resolveDestino` (jid/nome/dm → pasta real). `slugify(grupo)` sozinho
 * transforma jid em `120363...-g-us` / `5511...-s-whatsapp-net` e perde
 * grupos renomeados — a pasta não existe e fromMe/participant ficam vazios.
 */
export function pastaDoChat(destino: { slug?: string }, grupo: string): string {
  return destino.slug ?? slugify(grupo);
}

/** Campos mínimos da mensagem alvo pra montar a key da reação. */
export type MsgAlvoReacao = {
  id: string;
  fromMe?: boolean;
  sender?: string | null;
};

export type AlvoReacao =
  | { found: true; fromMe: boolean; participant?: string }
  | { found: false };

/**
 * Resolve fromMe/participant da reação a partir do histórico.
 * Retorna `found: false` quando o msgId não está na pasta — o chamador
 * deve falhar em vez de mandar a reação com key incompleta.
 */
export function alvoDaReacao(msgs: MsgAlvoReacao[], msgId: string): AlvoReacao {
  const alvo = msgs.find((m) => m.id === msgId);
  if (!alvo) return { found: false };
  const fromMe = alvo.fromMe === true;
  return {
    found: true,
    fromMe,
    participant: fromMe ? undefined : (alvo.sender ?? undefined),
  };
}
