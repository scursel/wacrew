import { NextResponse } from "next/server";
import { atendenteDoPedido, respostaDeErro } from "@/lib/equipe/acesso";
import { classificarEsperandoDaEquipe } from "@/lib/caixa-dados";
import { paginaDoAtendente } from "@/lib/equipe/pagina";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/atendimento/classificar: o mesmo disparo da área da equipe, só sobre
 * os chats liberados de quem pede. O GET /api/atendimento/fila só lê; quem grava
 * a sugestão da IA é este POST, chamado pela UI.
 */
export async function POST() {
  try {
    await atendenteDoPedido();
    const p = await paginaDoAtendente();
    if (!p) return NextResponse.json({ error: "Autenticação necessária." }, { status: 401 });
    void classificarEsperandoDaEquipe(p.a.chats, p.canonicoDe).catch(() => {
      // Ver /api/caixa/classificar: falha nunca segura a fila.
    });
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (e) {
    return respostaDeErro(e);
  }
}
