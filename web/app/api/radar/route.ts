import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { writeJsonAtomic } from "@/lib/json-store";
import { dirDaLinha, linhaIdDoPedido, urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Status/config vivem no DATA_DIR do coletor de cada linha (padrão = raiz, como hoje).
const STATUS = (linhaId?: string) => join(dirDaLinha(linhaId), ".radar-status.json");
const CONFIG = (linhaId?: string) => join(dirDaLinha(linhaId), "radar.config.json");

const DEFAULTS = {
  ativo: false,
  dataCorte: null as string | null,
  prazoMinimoMin: 120,
  intervaloMin: 15,
  digestCooldownMin: 120,
};

async function lerConfig(linhaId?: string) {
  try {
    return { ...DEFAULTS, ...(JSON.parse(await readFile(CONFIG(linhaId), "utf8")) as object) };
  } catch {
    return { ...DEFAULTS };
  }
}

/** Status + config do radar de sem-resposta (fonte única de "pendência"); `?linha=` escolhe a linha. */
export async function GET(req: Request) {
  let linhaId: string;
  try {
    linhaId = linhaIdDoPedido(null, new URL(req.url).searchParams.get("linha"));
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  let status: unknown = null;
  try {
    status = JSON.parse(await readFile(STATUS(linhaId), "utf8"));
  } catch {
    /* coletor ainda não rodou um tick */
  }
  return NextResponse.json({ status, config: await lerConfig(linhaId), linha: linhaId });
}

export async function POST(req: Request) {
  let body: {
    acao?: string;
    ativo?: boolean;
    dataCorte?: string | null;
    prazoMinimoMin?: number;
    intervaloMin?: number;
    digestCooldownMin?: number;
    linha?: string;
  };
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

  // "Varrer agora" — repassa pro control server do coletor da linha.
  if (body.acao === "agora") {
    try {
      const res = await fetch(`${urlDeControleDoPedido(null, linhaId)}/radar`, {
        method: "POST",
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      return NextResponse.json(data, { status: res.status });
    } catch {
      return NextResponse.json({ error: "coletor inacessível" }, { status: 502 });
    }
  }

  const atual = await lerConfig(linhaId);
  const prox = { ...atual };
  if (typeof body.ativo === "boolean") prox.ativo = body.ativo;
  if (
    body.dataCorte === null ||
    (typeof body.dataCorte === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.dataCorte))
  ) {
    prox.dataCorte = body.dataCorte;
  }
  for (const k of ["prazoMinimoMin", "intervaloMin", "digestCooldownMin"] as const) {
    const v = body[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 1 && v <= 10080) prox[k] = Math.round(v);
  }
  await writeJsonAtomic(CONFIG(linhaId), prox);
  return NextResponse.json({ config: prox });
}
