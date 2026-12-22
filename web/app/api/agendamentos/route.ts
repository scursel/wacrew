import { NextResponse } from "next/server";
import { criarAgendamentoServico, lerAgendamentos } from "@/lib/agendamento";
import { normalizarChave, slugDeChave } from "@/lib/linhas";
import { registroDeLinhas } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?chave= — agendamentos da conversa (donos usam também para listar próximas do Hoje). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const chave = (url.searchParams.get("chave") ?? url.searchParams.get("slug") ?? "").trim();
  // Registros guardam a chave canônica (composta na secundária, slug na
  // principal); normalizar o pedido antes de comparar impede que `dm-x` case
  // com registros cuja `chave` é `oficina--...`/de outra linha.
  let chaveCanonica = chave;
  if (chave) {
    try {
      chaveCanonica = normalizarChave(chave, registroDeLinhas());
    } catch {
      chaveCanonica = chave;
    }
  }
  const todos = await lerAgendamentos();
  const lista = Object.values(todos)
    .filter((a) => !chave || a.chave === chaveCanonica)
    .sort((x, y) => (x.inicio < y.inicio ? -1 : 1));
  return NextResponse.json({ agendamentos: lista });
}

/** POST {chave, servico, inicio, fim?, veiculoId?} — agenda (Google quando conectado; sempre local). */
export async function POST(req: Request) {
  const corpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const chave =
    (typeof corpo.chave === "string" ? corpo.chave.trim() : "") ||
    (typeof corpo.slug === "string" ? corpo.slug.trim() : "");
  const servico = typeof corpo.servico === "string" ? corpo.servico.trim() : "";
  const inicio = typeof corpo.inicio === "string" ? corpo.inicio.trim() : "";
  if (!chave || !servico || !inicio || Number.isNaN(Date.parse(inicio))) {
    return NextResponse.json(
      { error: "chave, servico e inicio (data/hora) são obrigatórios" },
      { status: 400 },
    );
  }
  try {
    const resultado = await criarAgendamentoServico({
      chave,
      slug: slugDeChave(chave),
      servico,
      inicio,
      fim: typeof corpo.fim === "string" && corpo.fim.trim() ? corpo.fim.trim() : null,
      veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
      por: "@dono",
    });
    return NextResponse.json({ ok: true, ...resultado });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "falha ao agendar" },
      { status: 502 },
    );
  }
}
