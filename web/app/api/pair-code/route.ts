import { NextResponse } from "next/server";
import { cabecalhoControle, urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

export async function POST(req: Request) {
  let body: { number?: unknown; linha?: unknown };
  try {
    body = (await req.json()) as { number?: unknown; linha?: unknown };
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const number = typeof body.number === "string" ? body.number.replace(/\D/g, "") : "";
  if (!number) {
    return NextResponse.json({ error: "Informe o número com DDI." }, { status: 400 });
  }

  let controle: string;
  try {
    controle = urlDeControleDoPedido(null, typeof body.linha === "string" ? body.linha : null);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  try {
    const res = await fetch(`${controle}/pair-code`, {
      method: "POST",
      headers: cabecalhoControle(),
      body: JSON.stringify({ number }),
      signal: AbortSignal.timeout(15_000),
    });
    const data = (await res.json()) as { ok?: boolean; code?: string; error?: string };
    if (!res.ok || !data.ok) {
      return NextResponse.json({ error: data.error ?? "falha ao gerar código" }, { status: res.status || 502 });
    }
    return NextResponse.json({ ok: true, code: data.code });
  } catch {
    return NextResponse.json(
      { error: "O serviço do WhatsApp está parado. Não foi possível gerar o código." },
      { status: 502 },
    );
  }
}
