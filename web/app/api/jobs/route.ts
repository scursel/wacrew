import { NextResponse } from "next/server";
import { aprovarJob, dispensarJob, listarJobs, type EstadoJob } from "@/lib/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Envios aprováveis do dono (spec L6): listar/aprovar/dispensar via coletor.
 * Aprovar nunca envia na hora — só muda o estado do job; quem envia é o
 * Agendador do coletor pela fila humanizada.
 */
export async function GET(req: Request) {
  const estado = new URL(req.url).searchParams.get("estado") as EstadoJob | null;
  const jobs = await listarJobs(estado ?? undefined);
  return NextResponse.json({ jobs });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as { id?: unknown; acao?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id.trim() : "";
  if (!id || (body?.acao !== "aprovar" && body?.acao !== "dispensar")) {
    return NextResponse.json({ error: "id e acao (aprovar|dispensar) são obrigatórios" }, { status: 400 });
  }
  try {
    const job = body.acao === "aprovar" ? await aprovarJob(id) : await dispensarJob(id);
    return NextResponse.json({ ok: true, job });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "falha ao decidir o envio" },
      { status: 502 },
    );
  }
}
