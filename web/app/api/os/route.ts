import { NextResponse } from "next/server";
import { ETAPAS_OS, definirEtapaOS, limparEtapaOS, type EtapaOS } from "@/lib/os";
import { contextoOS } from "@/lib/os-servico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function chaveDe(req: Request, corpo?: Record<string, unknown> | null): string {
  const daQuery = new URL(req.url).searchParams.get("chave") ?? "";
  const doCorpo =
    (typeof corpo?.chave === "string" ? corpo.chave : "") ||
    (typeof corpo?.slug === "string" ? corpo.slug : "");
  return (daQuery || doCorpo).trim();
}

/** GET ?chave= — etapa atual da OS, previsão vencida e aviso sugerido. */
export async function GET(req: Request) {
  const chave = chaveDe(req);
  if (!chave) return NextResponse.json({ error: "chave inválida" }, { status: 400 });
  return NextResponse.json({ chave, ...(await contextoOS(chave)) });
}

/** POST {chave, etapa, previsaoEm?, nota?, veiculoId?} — grava ou limpa (etapa: null|"") a etapa e devolve o contexto. */
export async function POST(req: Request) {
  let corpo: Record<string, unknown>;
  try {
    corpo = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const chave = chaveDe(req, corpo);
  if (!chave) return NextResponse.json({ error: "chave inválida" }, { status: 400 });
  const nota = typeof corpo.nota === "string" ? corpo.nota : undefined;
  if (corpo.etapa === null || corpo.etapa === "") {
    await limparEtapaOS(chave, { por: "@dono", nota });
    const ctx = await contextoOS(chave);
    return NextResponse.json({ ok: true, chave, ...ctx });
  }
  const etapa = corpo.etapa as EtapaOS;
  if (!(ETAPAS_OS as string[]).includes(etapa)) {
    return NextResponse.json({ error: "etapa inválida" }, { status: 400 });
  }
  await definirEtapaOS(chave, etapa, {
    por: "@dono",
    previsaoEm: typeof corpo.previsaoEm === "string" ? corpo.previsaoEm : null,
    nota,
    veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
  });
  const ctx = await contextoOS(chave);
  return NextResponse.json({ ok: true, chave, ...ctx });
}

/** DELETE ?chave= — remove a marcação da etapa atual da OS. */
export async function DELETE(req: Request) {
  const corpo = ((await req.json().catch(() => null)) ?? null) as Record<string, unknown> | null;
  const chave = chaveDe(req, corpo);
  if (!chave) return NextResponse.json({ error: "chave inválida" }, { status: 400 });
  await limparEtapaOS(chave, {
    por: "@dono",
    nota: typeof corpo?.nota === "string" ? corpo.nota : undefined,
  });
  const ctx = await contextoOS(chave);
  return NextResponse.json({ ok: true, chave, ...ctx });
}
