import { NextResponse } from "next/server";
import { classificarEsperandoDoDono } from "@/lib/caixa-dados";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/caixa/classificar: dispara (em segundo plano) a sugestão de departamento
 * da IA para quem está esperando. É o caminho explícito de escrita — o GET
 * /api/caixa/fila só lê e não grava sugestão nenhuma. A lista de pendentes é
 * montada no servidor; o corpo é ignorado.
 */
export async function POST() {
  void classificarEsperandoDoDono().catch(() => {
    // Classificar nunca bloqueia a fila: falhou ao montar a espera ou ao chamar
    // a IA, a conversa segue sem sugestão e o próximo POST tenta de novo.
  });
  return NextResponse.json({ ok: true }, { status: 202 });
}
