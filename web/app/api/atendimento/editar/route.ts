import { acaoNoControle } from "@/lib/resposta-controle";
import { NextResponse } from "next/server";
import { atendenteDoPedido, conflitoDeConta, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { assinar, deveAssinar, nomeDeQuemEnvia, semAssinatura } from "@/lib/equipe/assinatura";
import { alvoMensagem } from "@/lib/equipe/alvo-mensagem";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { contaEsperada?: string; slug?: string; msgId?: string; texto?: string };
    const conflito = await conflitoDeConta(body.contaEsperada, a.usuario);
    if (conflito) return conflito;
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    const msgId = typeof body.msgId === "string" ? body.msgId.trim() : "";
    const texto = typeof body.texto === "string" ? body.texto.trim() : "";
    if (!msgId || !texto) {
      return NextResponse.json({ error: "msgId e texto são obrigatórios" }, { status: 400 });
    }
    const { groupJid: jid } = await alvoMensagem(a, slug, msgId, "editar");
    const assinado = (await deveAssinar(a.usuario.login))
      ? assinar(semAssinatura(texto), await nomeDeQuemEnvia(a.usuario.login))
      : texto;
    return await acaoNoControle(urlDeControleDoPedido(slug), "edit", { jid, msgId, text: assinado });
  } catch (e) {
    return respostaDeErro(e);
  }
}
