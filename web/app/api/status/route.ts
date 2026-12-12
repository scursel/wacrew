import { NextResponse } from "next/server";
import { readStatus } from "@/lib/config";
import { controlUrlDaLinha, linhaIdDoPedido } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const healthCache = new Map<string, { em: number; vivo: boolean }>();
const HEALTH_TTL_MS = 2000;

async function coletorVivo(linhaId: string): Promise<boolean> {
  const agora = Date.now();
  const cacheado = healthCache.get(linhaId);
  if (cacheado && agora - cacheado.em < HEALTH_TTL_MS) {
    return cacheado.vivo;
  }
  let vivo = false;
  try {
    const res = await fetch(`${controlUrlDaLinha(linhaId)}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(1000),
    });
    vivo = res.ok;
  } catch {
    vivo = false;
  }
  healthCache.set(linhaId, { em: agora, vivo });
  return vivo;
}

/** GET /api/status[?linha=<id>] — status/QR da linha (sem parâmetro, a padrão como hoje). */
export async function GET(req: Request) {
  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, new URL(req.url).searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  const [status, vivo] = await Promise.all([readStatus(linhaId), coletorVivo(linhaId)]);
  if (!vivo) {
    return NextResponse.json({
      ...status,
      connection: "offline",
      qr: null,
      pairingCode: null,
      linha: linhaId,
    });
  }
  return NextResponse.json({ ...status, linha: linhaId });
}
