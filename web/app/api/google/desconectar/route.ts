import { NextResponse } from "next/server";
import { invalidarSessao } from "@/lib/google/calendario";
import { revogar } from "@/lib/google/oauth";
import { apagarToken, lerToken } from "@/lib/google/token-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Revoga no Google (se ele responder) e apaga o token do volume. */
export async function POST() {
  const t = await lerToken();
  if (t) await revogar(t.refresh_token);
  invalidarSessao();
  await apagarToken();
  return NextResponse.json({ ok: true });
}
