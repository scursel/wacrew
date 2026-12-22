import { NextResponse } from "next/server";
import {
  corpoJson,
  ErroApi,
  jidDoSlug,
  preflight,
  respostaOk,
  resolverConversa,
  rota,
  slugValido,
} from "@/lib/api-v1";
import { erroAntiFlood } from "@/lib/anti-flood-feedback";
import { readGroupMessages } from "@/lib/data";
import { dsSend, dsTriage, ErroColetor } from "@/lib/data-source";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LIMITE_PADRAO = 100;
const LIMITE_MAX = 500;

function slugDaUrl(req: Request): string {
  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  // .../chats/<slug>/messages
  const slug = decodeURIComponent(partes[partes.length - 2] ?? "");
  if (!slugValido(slug)) throw new ErroApi("invalid_request", "slug inválido");
  return slug;
}

/** Chave/slug do path + `?linha=` resolvidos para a chave canônica da conversa. */
function conversaDaUrl(req: Request): { linha: string; slug: string; chave: string } {
  return resolverConversa(slugDaUrl(req), new URL(req.url).searchParams.get("linha"));
}

/**
 * Histórico do chat, do mais antigo para o mais recente dentro da janela.
 * Pagina para trás: `page.next` traz o id a passar em `before` para buscar o
 * bloco anterior.
 */
export const GET = rota("read", async ({ req }) => {
  const { chave } = conversaDaUrl(req);
  const url = new URL(req.url);
  const cru = Number(url.searchParams.get("limit"));
  const limit = Number.isFinite(cru) && cru > 0 ? Math.min(cru, LIMITE_MAX) : LIMITE_PADRAO;
  const before = url.searchParams.get("before") ?? undefined;
  if (before && !/^[\w=+/-]{1,128}$/.test(before)) {
    throw new ErroApi("invalid_request", "before inválido");
  }

  const mensagens = await readGroupMessages(chave, { limit, before });
  const primeira = mensagens[0]?.id ?? null;
  return respostaOk(
    mensagens.map((m) => ({
      id: m.id,
      timestamp: m.timestamp,
      fromMe: m.fromMe,
      sender: m.sender,
      senderName: m.senderName,
      type: m.type,
      text: m.text ?? null,
      quotedText: m.quotedText ?? null,
      quotedSender: m.quotedSender ?? null,
      mediaPath: m.mediaPath ?? null,
      transcript: m.transcript ?? null,
      reactions: m.reactions ?? [],
      receipt: m.receipt ?? null,
      edited: m.edited ?? false,
      deleted: m.deleted ?? false,
    })),
    { page: { next: primeira, hasMore: mensagens.length === limit } },
  );
});

interface CorpoEnvio {
  text?: string;
  /** true entrega o texto inteiro num balão só, em vez de fatiar. */
  oneBalloon?: boolean;
  /** Entrega com ritmo humano (visto, digitando, pausas). Default true. */
  human?: boolean;
  media?: { url: string; kind: string; fileName?: string; caption?: string };
}

/**
 * Envia no chat: texto ou mídia por URL. A resposta devolve o `mode` do chat —
 * `confirm` significa que a convenção interna pede aprovação humana antes de
 * mandar; a API não bloqueia, mas informa para o integrador decidir.
 *
 * A v1 é token de API/integrador, não um atendente logado: NÃO aplica os
 * bloqueios de estilo da equipe (`motivoDeRecusa` / recentesDaConta), que valem
 * só para a UI de atendimento. Validação de formato fica aqui; conduta, não.
 */
export const POST = rota("write", async ({ req }) => {
  const { linha, slug, chave } = conversaDaUrl(req);
  const jid = await jidDoSlug(chave);
  if (!jid) throw new ErroApi("not_found", `não consegui resolver o destino de "${chave}"`);
  const corpo = await corpoJson<CorpoEnvio>(req);
  const triagem = await dsTriage();
  const mode = triagem.autonomo?.[chave] === true ? "autonomous" : "confirm";

  if (corpo.media) {
    const { url, kind, fileName, caption } = corpo.media;
    if (!url || !kind) throw new ErroApi("invalid_request", "media.url e media.kind são obrigatórios");
    const res = await fetch(`${urlDeControleDoPedido(chave)}/send-media-url`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jid, url, kind, fileName, caption }),
      signal: AbortSignal.timeout(30_000),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      jid?: string;
      jid_corrigido_de?: string;
    };
    if (!res.ok || !data.ok) {
      const message = data.error ?? "falha ao enviar mídia";
      throw (
        erroAntiFlood(res.status, data, message) ??
        (res.status >= 400 && res.status < 500
          ? new ErroApi("invalid_request", message)
          : new ErroApi("internal", message))
      );
    }
    const entregue = typeof data.jid === "string" ? data.jid : jid;
    return respostaOk({
      slug,
      linha,
      jid: entregue,
      ...(typeof data.jid_corrigido_de === "string" ? { jidCorrigidoDe: data.jid_corrigido_de } : {}),
      mode,
      sent: "media",
    });
  }

  const text = corpo.text?.trim();
  if (!text) throw new ErroApi("invalid_request", "text ou media é obrigatório");
  let envio: Awaited<ReturnType<typeof dsSend>>;
  try {
    envio = await dsSend(jid, text, {
      humano: corpo.human !== false,
      slug: chave,
      typos: triagem.typos?.[chave] === true,
      umBalao: corpo.oneBalloon === true,
    });
  } catch (e) {
    if (e instanceof ErroColetor && e.status >= 400 && e.status < 500) {
      throw new ErroApi("invalid_request", e.message);
    }
    throw e;
  }
  // Envio humanizado devolve ticket (entrega agendada): o integrador precisa dele
  // para acompanhar ou cancelar via status_envio/cancelar_envio.
  return respostaOk({
    slug,
    linha,
    jid: envio.jid ?? jid,
    ...(envio.jid_corrigido_de !== undefined ? { jidCorrigidoDe: envio.jid_corrigido_de } : {}),
    mode,
    sent: "text",
    ...(envio.ticket !== undefined ? { ticket: envio.ticket } : {}),
    ...(envio.previsao_s !== undefined ? { startsInSeconds: envio.previsao_s } : {}),
    ...(envio.duracao_s !== undefined ? { typingSeconds: envio.duracao_s } : {}),
  });
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
