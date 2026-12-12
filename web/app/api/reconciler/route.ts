import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { writeJsonAtomic } from "@/lib/json-store";
import { dirDaLinha, linhaIdDoPedido, urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Status/config no DATA_DIR do coletor de cada linha (padrão = raiz, como hoje).
const STATUS = (linhaId?: string) => join(dirDaLinha(linhaId), ".reconciler-status.json");
const CONFIG = (linhaId?: string) => join(dirDaLinha(linhaId), "reconciler.config.json");

/** Status + config da sincronização automática (lido pelo /config e /clientes); `?linha=` escolhe a linha. */
export async function GET(req: Request) {
  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, new URL(req.url).searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  let status: unknown = null;
  let intervaloMin = 15;
  try {
    status = JSON.parse(await readFile(STATUS(linhaId), "utf8"));
  } catch {
    /* coletor ainda não rodou um ciclo */
  }
  try {
    const cfg = JSON.parse(await readFile(CONFIG(linhaId), "utf8")) as { intervaloMin?: number };
    if (typeof cfg.intervaloMin === "number") intervaloMin = cfg.intervaloMin;
  } catch {
    /* sem config → default */
  }
  return NextResponse.json({ status, intervaloMin, linha: linhaId });
}

export async function POST(req: Request) {
  let body: { intervaloMin?: number; acao?: string; linha?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "corpo inválido" }, { status: 400 });
  }

  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, body.linha ?? null);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }

  // "Sincronizar agora" — repassa pro control server do coletor da linha.
  if (body.acao === "agora") {
    try {
      const res = await fetch(`${urlDeControleDoPedido(null, linhaId)}/reconcile`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return NextResponse.json(data, { status: res.status });
    } catch {
      return NextResponse.json({ error: "coletor fora do ar" }, { status: 502 });
    }
  }

  if (
    typeof body.intervaloMin === "number" &&
    Number.isFinite(body.intervaloMin) &&
    body.intervaloMin >= 1 &&
    body.intervaloMin <= 10080
  ) {
    const valor = Math.round(body.intervaloMin);
    await writeJsonAtomic(CONFIG(linhaId), { intervaloMin: valor });
    return NextResponse.json({ ok: true, intervaloMin: valor });
  }

  return NextResponse.json({ error: "ação inválida" }, { status: 400 });
}
