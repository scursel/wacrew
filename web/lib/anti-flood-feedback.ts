type Acao = { tool: string; args: Record<string, unknown> };

interface FeedbackAntiFlood {
  regra: string;
  requer_revisao?: boolean;
  ler?: Acao;
  liberar?: Acao;
}

export class ErroAntiFlood extends Error {
  constructor(message: string, readonly feedback: FeedbackAntiFlood) {
    super(message);
  }
}

/** Preserva a decisão do coletor sem confundir 429 de outros serviços com anti-flood. */
export function erroAntiFlood(status: number, body: unknown, message: string): ErroAntiFlood | undefined {
  if (status !== 429 || !body || typeof body !== 'object' || !('anti_flood' in body)) return;
  const feedback = body.anti_flood;
  if (!feedback || typeof feedback !== 'object' || !('regra' in feedback)) return;
  if (typeof feedback.regra === 'string') return new ErroAntiFlood(message, feedback as FeedbackAntiFlood);
}
