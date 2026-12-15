import { NextResponse } from "next/server";
import { atendenteDoPedido, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { marcarVisto } from "@/lib/equipe/visto";
import { setLastSeenVarios } from "@/lib/triage";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as { slug?: unknown };
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    // A conversa aberta junta os irmãos de DM liberados: todos ficam vistos.
    // O visto também vai para o compartilhado da equipe (`.triage.json`), como o do dono em /api/triage.
    const agora = new Date().toISOString();
    const chaves = await irmaosLiberados(a, slug);
    for (const s of chaves) await marcarVisto(a.usuario.login, s, agora);
    await setLastSeenVarios(chaves, agora);
    // Contrato O2: a fila confirma o estado a partir do que foi gravado e deste instante;
    // `confirmadoEmMs` é a versão pós-escrita (leitura iniciada durante a gravação não aposenta).
    return NextResponse.json({ ok: true, slug, chaves, vistoEm: agora, confirmadoEmMs: Date.now() });
  } catch (e) {
    return respostaDeErro(e);
  }
}
