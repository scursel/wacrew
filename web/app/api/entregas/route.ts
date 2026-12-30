import { NextResponse } from "next/server";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

/** GET /api/entregas[?jid=|?ticket=][&slug=|&linha=] — estado das entregas (proxy do control da linha). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const ticket = url.searchParams.get("ticket");
  const jid = url.searchParams.get("jid");
  const alvo = ticket
    ? `/entregas/${encodeURIComponent(ticket)}`
    : jid
      ? `/entregas?jid=${encodeURIComponent(jid)}`
      : "/entregas";
  let controle: string;
  try {
    controle = urlDeControleDoPedido(url.searchParams.get("slug"), url.searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  try {
    const res = await fetch(`${controle}${alvo}`);
    const data = (await res.json()) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "O WhatsApp está desconectado." }, { status: 502 });
  }
}
