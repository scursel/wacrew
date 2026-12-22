import { NextResponse } from "next/server";
import { criarAgendamentoServico, lerAgendamentos } from "@/lib/agendamento";
import { slugDeChave } from "@/lib/linhas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?chave= — agendamentos da conversa (donos usam também para listar próximas do Hoje). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const chave = (url.searchParams.get("chave") ?? url.searchParams.get("slug") ?? "").trim();
  // Chave composta (`linha--slug`) casa só por `a.chave`; o fallback por slug
  // puro é só para o legado de linha única e não cruza linhas quando composto.
  const composta = chave.includes("--");
  const todos = await lerAgendamentos();
  const lista = Object.values(todos)
    .filter((a) => !chave || a.chave === chave || (!composta && a.slug === chave))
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
