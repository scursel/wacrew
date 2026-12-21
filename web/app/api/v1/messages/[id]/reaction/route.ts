import { NextResponse } from "next/server";
import { corpoJson, ErroApi, jidDoSlug, preflight, respostaOk, resolverConversa, rota, slugValido } from "@/lib/api-v1";
import { readGroupMessages } from "@/lib/data";
import { dsReact } from "@/lib/data-source";
import { alvoDaReacao } from "@/lib/reagir-alvo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function idDaUrl(req: Request): string {
  const partes = new URL(req.url).pathname.split("/").filter(Boolean);
  // .../messages/<id>/reaction
  const id = decodeURIComponent(partes[partes.length - 2] ?? "");
  if (!/^[\w=+/-]{1,128}$/.test(id)) throw new ErroApi("invalid_request", "id inválido");
  return id;
}

interface CorpoReacao {
  chat?: string;
  emoji?: string;
  /** Autor da mensagem reagida — necessário em grupo. */
  participant?: string;
  fromMe?: boolean;
}

/**
 * Key da reação (fromMe/participant) no histórico quando o chamador não manda
 * override; sem a key completa o WhatsApp descarta a reação em silêncio.
 */
async function chaveDaReacao(
  chave: string,
  id: string,
  corpo: CorpoReacao,
): Promise<{ participant: string | undefined; fromMe: boolean | undefined }> {
  if (corpo.participant !== undefined || corpo.fromMe !== undefined) {
    return { participant: corpo.participant, fromMe: corpo.fromMe };
  }
  const alvo = alvoDaReacao(await readGroupMessages(chave), id);
  if (!alvo.found) {
    throw new ErroApi("not_found", `mensagem "${id}" não encontrada em "${corpo.chat}"`);
  }
  return { participant: alvo.participant, fromMe: alvo.fromMe };
}

/** PUT porque reagir é idempotente: define a reação, não acumula. Emoji vazio remove. */
export const PUT = rota("write", async ({ req }) => {
  const id = idDaUrl(req);
  const corpo = await corpoJson<CorpoReacao>(req);
  if (!corpo.chat || !slugValido(corpo.chat)) {
    throw new ErroApi("invalid_request", "chat (slug) é obrigatório");
  }
  const { linha, chave } = resolverConversa(corpo.chat, new URL(req.url).searchParams.get("linha"));
  const jid = await jidDoSlug(chave);
  if (!jid) throw new ErroApi("not_found", `chat "${corpo.chat}" não encontrado`);
  const { participant, fromMe } = await chaveDaReacao(chave, id, corpo);
  await dsReact(jid, id, corpo.emoji ?? "", participant, fromMe, linha);
  return respostaOk({ id, chat: corpo.chat, emoji: corpo.emoji ?? "" });
});

export const DELETE = rota("write", async ({ req }) => {
  const id = idDaUrl(req);
  const corpo = await corpoJson<CorpoReacao>(req).catch(() => ({}) as CorpoReacao);
  if (!corpo.chat || !slugValido(corpo.chat)) {
    throw new ErroApi("invalid_request", "chat (slug) é obrigatório");
  }
  const { linha, chave } = resolverConversa(corpo.chat, new URL(req.url).searchParams.get("linha"));
  const jid = await jidDoSlug(chave);
  if (!jid) throw new ErroApi("not_found", `chat "${corpo.chat}" não encontrado`);
  const { participant, fromMe } = await chaveDaReacao(chave, id, corpo);
  await dsReact(jid, id, "", participant, fromMe, linha);
  return respostaOk({ id, chat: corpo.chat, emoji: "" });
});

export const OPTIONS = (req: Request): NextResponse => preflight(req);
