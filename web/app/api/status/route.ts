import { NextResponse } from "next/server";
import { statusConferido } from "@/lib/coletor-vivo";
import { linhaIdDoPedido } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/status[?linha=<id>] — status/QR da linha (sem parâmetro, a padrão como hoje). */
export async function GET(req: Request) {
  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, new URL(req.url).searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  return NextResponse.json({ ...(await statusConferido(linhaId)), linha: linhaId });
}
