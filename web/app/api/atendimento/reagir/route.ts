import { acaoNoControle } from "@/lib/resposta-controle";
import { NextResponse } from "next/server";
import { readGroupRecords } from "@/lib/data";
import { atendenteDoPedido, conflitoDeConta, ErroHttp, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { registrosDaConversa } from "@/lib/equipe/envio";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

/** A chave da reação sai do histórico da conversa (com o irmão de DM) — o atendente só manda o id. */
export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { contaEsperada?: string; slug?: string; msgId?: string; emoji?: string };
    const conflito = await conflitoDeConta(body.contaEsperada, a.usuario);
    if (conflito) return conflito;
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    if (typeof body.emoji !== "string") return NextResponse.json({ error: "emoji é obrigatório" }, { status: 400 });
    if (typeof body.msgId !== "string") return NextResponse.json({ error: "msgId é obrigatório" }, { status: 400 });
    const registros = await registrosDaConversa(await irmaosLiberados(a, slug), readGroupRecords);
    const alvo = registros.find((r) => r.id === body.msgId);
    if (!alvo) throw new ErroHttp(404, "mensagem não encontrada neste chat");
    return await acaoNoControle(urlDeControleDoPedido(slug), "react", {
      jid: alvo.groupJid, msgId: alvo.id, participant: alvo.sender, fromMe: Boolean(alvo.fromMe), emoji: body.emoji,
    });
  } catch (e) {
    return respostaDeErro(e);
  }
}
