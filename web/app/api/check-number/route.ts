import { NextResponse } from "next/server";
import { chaveDe, outraLinhaComDm } from "@/lib/linhas";
import { DATA_DIR, linhaIdDoPedido, registroDeLinhas, urlDeControleDoPedido } from "@/lib/paths";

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
  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, typeof body.linha === "string" ? body.linha : null);
    controle = urlDeControleDoPedido(null, linhaId);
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
    // Multi-linha (fatia 9): avisa (sem bloquear) se o número já tem conversa
    // em outra linha — a tela linka para lá em vez de duplicar em silêncio.
    const registro = registroDeLinhas();
    const outra = outraLinhaComDm(number, linhaId, registro, DATA_DIR);
    return NextResponse.json({
      exists: Boolean(data.exists),
      jid: data.jid ?? null,
      ...(outra ? { outraLinha: chaveDe(outra.linha, outra.slug, registro) } : {}),
    });
  } catch {
    return NextResponse.json(
      { error: "O WhatsApp está desconectado. Não foi possível verificar o número." },
      { status: 502 },
    );
  }
}
