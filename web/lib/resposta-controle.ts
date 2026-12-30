import { NextResponse } from "next/server";

/**
 * Falhas de envio via coletor, padronizadas. Regra: só a recusa COMPROVADA mantém o
 * status e o texto do coletor; qualquer outra coisa (5xx, 200 sem ok, HTML/truncado,
 * conexão caiu no meio) vira 502 pedindo para conferir a conversa — afirmar "não
 * saiu" sem prova fazia a pessoa reenviar e duplicar a mensagem.
 */

export const MSG_ENVIO_INCERTO = "Não foi possível confirmar o envio. Confira a conversa antes de tentar de novo.";
export const MSG_ENVIO_SEM_CONEXAO = "O WhatsApp está desconectado. A mensagem não saiu.";
export const MSG_MIDIA_INCERTA = "Não foi possível confirmar o envio do arquivo. Confira a conversa antes de tentar de novo.";
export const MSG_MIDIA_SEM_CONEXAO = "O WhatsApp está desconectado. O arquivo não saiu.";
export const MSG_REACAO_INCERTA = "Não foi possível confirmar a reação. Confira a conversa antes de tentar de novo.";
export const MSG_REACAO_SEM_CONEXAO = "O WhatsApp está desconectado. A reação não saiu.";

/** ECONNREFUSED = o pedido nem chegou ao coletor: prova de que nada saiu. */
export function conexaoRecusada(e: unknown): boolean {
  return (e as { cause?: { code?: string } } | null)?.cause?.code === "ECONNREFUSED";
}

/** JSON da resposta do coletor; HTML, truncado ou vazio vira null (resposta inválida). */
export async function lerJsonControle(res: Response): Promise<Record<string, unknown> | null> {
  const data: unknown = await res.json().catch(() => null);
  return data !== null && typeof data === "object" ? (data as Record<string, unknown>) : null;
}

export interface FalhaControle {
  /** Status HTTP do coletor (0 quando a chamada nem chegou a responder). */
  status: number;
  /** JSON lido do coletor (null = resposta inválida). */
  data: Record<string, unknown> | null;
  /** Erro de transporte (fetch rejeitou): define semConexao × incerta. */
  erroTransporte?: unknown;
  incerta: string;
  semConexao: string;
  /** Campos extras de uma recusa comprovada (ex.: anti_flood). */
  extras?: (data: Record<string, unknown>) => Record<string, unknown>;
}

export function falhaDoControle(o: FalhaControle): NextResponse {
  if (o.erroTransporte !== undefined) {
    return NextResponse.json(
      { error: conexaoRecusada(o.erroTransporte) ? o.semConexao : o.incerta },
      { status: 502 },
    );
  }
  if (o.data && o.status >= 400 && o.status < 500 && typeof o.data.error === "string") {
    return NextResponse.json({ error: o.data.error, ...o.extras?.(o.data) }, { status: o.status });
  }
  return NextResponse.json({ error: o.incerta }, { status: 502 });
}

/** Campos extras comuns: anti_flood do coletor em recusas 429. */
export function extrasAntiFlood(data: Record<string, unknown>): Record<string, unknown> {
  return data.anti_flood ? { anti_flood: data.anti_flood } : {};
}
