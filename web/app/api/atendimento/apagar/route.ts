import { acaoNoControle } from "@/lib/resposta-controle";
import { NextResponse } from "next/server";
import { atendenteDoPedido, conflitoDeConta, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { alvoMensagem } from "@/lib/equipe/alvo-mensagem";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { contaEsperada?: string; slug?: string; msgId?: string };
    const conflito = await conflitoDeConta(body.contaEsperada, a.usuario);
    if (conflito) return conflito;
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    const msgId = typeof body.msgId === "string" ? body.msgId.trim() : "";
    if (!msgId) return NextResponse.json({ error: "msgId é obrigatório" }, { status: 400 });
    const { groupJid: jid } = await alvoMensagem(a, slug, msgId, "apagar");
    return await acaoNoControle(urlDeControleDoPedido(slug), "message", { jid, msgId, fromMe: true });
  } catch (e) {
    return respostaDeErro(e);
  }
}
