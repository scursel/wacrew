import { NextResponse } from "next/server";
import { urlDeControleDoPedido } from "@/lib/paths";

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
    const res = await fetch(`${controle}/check-number`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = (await res.json()) as { exists?: boolean; jid?: string | null; error?: string };
    if (!res.ok) {
      return NextResponse.json({ error: data.error ?? "falha ao verificar número" }, { status: res.status || 502 });
    }
    return NextResponse.json({ exists: Boolean(data.exists), jid: data.jid ?? null });
  } catch {
    return NextResponse.json(
      { error: "Coletor offline — inicie o coletor para verificar o número." },
      { status: 502 },
    );
  }
}
