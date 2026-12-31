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

/** ECONNREFUSED = o pedido nem chegou ao coletor: prova de que nada saiu. */
export function conexaoRecusada(e: unknown): boolean {
  return (e as { cause?: { code?: string } } | null)?.cause?.code === "ECONNREFUSED";
}

/** HTML, JSON truncado e uma confirmação contraditória não provam sucesso. */
export async function lerJsonControle(res: Response): Promise<Record<string, unknown> | null> {
  const data: unknown = await res.json().catch(() => null);
  if (!data || typeof data !== "object" || (res.ok && "error" in data && data.error)) return null;
  return data as Record<string, unknown>;
}

/** Uma recusa local nunca vira um novo envio, mesmo com um coletor antigo. */
export async function confirmarEnvio(controle: string, pedido: {
  rota: "/send" | "/send-media";
  jid: string;
  usuario: string;
  idempotencia: unknown;
  versaoContato?: number;
}) {
  if (typeof pedido.idempotencia !== "string" || !pedido.idempotencia) return null;
  const res = await fetch(`${controle}/confirmar-envio`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...pedido, ator: "painel" }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  if (res?.status !== 200) return null;
  const dados = await lerJsonControle(res);
  return dados?.ok === true && dados.duplicado === true && Number.isSafeInteger(dados.iniciadoEm) ? dados : null;
}

/** A primeira confirmação também pode chegar depois de uma repetição e de uma decisão da equipe. */
export function inicioDoEnvio(dados: Record<string, unknown>) {
  if (typeof dados.iniciadoEm === "number" && Number.isSafeInteger(dados.iniciadoEm)) {
    return { inicioEnvio: dados.iniciadoEm };
  }
  return dados.duplicado === true ? { inicioEnvio: 0 } : {};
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

export async function acaoNoControle(controle: string, rota: "react" | "edit" | "message", corpo: object) {
  const acao = { react: "reação", edit: "edição", message: "exclusão" }[rota];
  let erroTransporte: unknown;
  const res = await fetch(`${controle}/${rota}`, {
    method: rota === "message" ? "DELETE" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
    signal: AbortSignal.timeout(10_000),
  }).catch((e) => { erroTransporte = e; return null; });
  const data = res && await lerJsonControle(res);
  if (res?.ok && data?.ok === true) return NextResponse.json({ ok: true });
  return falhaDoControle({
    status: res?.status ?? 0,
    data,
    erroTransporte,
    incerta: `Não foi possível confirmar a ${acao}. Confira a conversa antes de tentar de novo.`,
    semConexao: `O WhatsApp está desconectado. A ${acao} não foi enviada.`,
  });
}
