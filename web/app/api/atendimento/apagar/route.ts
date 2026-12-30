import { NextResponse } from "next/server";
import { atendenteDoPedido, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { alvoMensagem } from "@/lib/equipe/alvo-mensagem";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { slug?: string; msgId?: string };
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    const msgId = typeof body.msgId === "string" ? body.msgId.trim() : "";
    if (!msgId) return NextResponse.json({ error: "msgId é obrigatório" }, { status: 400 });
    const { groupJid: jid } = await alvoMensagem(a, slug, msgId, "apagar");
    const res = await fetch(`${urlDeControleDoPedido(slug)}/message`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jid, msgId, fromMe: true }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!res) return NextResponse.json({ error: "O WhatsApp está desconectado." }, { status: 502 });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      return NextResponse.json({ error: data.error ?? "falha ao apagar mensagem" }, { status: res.status || 502 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaDeErro(e);
  }
}
