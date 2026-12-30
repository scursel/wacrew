import { NextResponse } from "next/server";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

/**
 * GET /api/anti-flood — chats com envio automático bloqueado pelo anti-flood.
 * POST /api/anti-flood {alvo} — libera um chat (jid, slug, número ou "todos").
 * É o que a tool liberar_anti_flood do MCP usa.
 */
export async function GET(req: Request) {
  let controle: string;
  try {
    controle = urlDeControleDoPedido(null, new URL(req.url).searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  try {
    const res = await fetch(`${controle}/anti-flood`, { signal: AbortSignal.timeout(10_000) });
    const data = (await res.json()) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "O WhatsApp está desconectado." }, { status: 502 });
  }
}

export async function POST(req: Request) {
  let body: { alvo?: string; linha?: string };
  try {
    body = (await req.json()) as { alvo?: string; linha?: string };
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  if (!body.alvo?.trim()) {
    return NextResponse.json({ error: "alvo é obrigatório" }, { status: 400 });
  }
  let controle: string;
  try {
    controle = urlDeControleDoPedido(body.alvo?.includes("--") ? body.alvo : null, body.linha ?? null);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  try {
    const res = await fetch(`${controle}/anti-flood/liberar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ alvo: body.alvo }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json()) as unknown;
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: "O WhatsApp está desconectado." }, { status: 502 });
  }
}
