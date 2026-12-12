import { NextResponse } from "next/server";
import { lerCatalogo, removerItemCatalogo, salvarItemCatalogo, importarCsvCatalogo } from "@/lib/catalogo";
import { exportarCsvCatalogo, type EntradaItemCatalogo } from "@/lib/catalogo-busca";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Catálogo rápido de preços/serviços do dono (só ele edita; a equipe lê pela rota espelhada). */
export async function GET(req: Request) {
  const itens = await lerCatalogo();
  if (new URL(req.url).searchParams.get("formato") === "csv") {
    return new Response(exportarCsvCatalogo(itens), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="catalogo-precos.csv"`,
      },
    });
  }
  return NextResponse.json({ itens });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.acao !== "string") {
    return NextResponse.json({ error: "ação inválida" }, { status: 400 });
  }
  try {
    if (body.acao === "salvar") {
      const entrada = (body.item && typeof body.item === "object" ? body.item : body) as EntradaItemCatalogo & { id?: string };
      const item = await salvarItemCatalogo(entrada);
      return NextResponse.json({ ok: true, item });
    }
    if (body.acao === "remover") {
      if (typeof body.id !== "string" || !body.id) {
        return NextResponse.json({ error: "id obrigatório" }, { status: 400 });
      }
      const removeu = await removerItemCatalogo(body.id);
      return NextResponse.json({ ok: true, removeu });
    }
    if (body.acao === "importar") {
      if (typeof body.csv !== "string" || !body.csv.trim()) {
        return NextResponse.json({ error: "cole o conteúdo do CSV para importar" }, { status: 400 });
      }
      const r = await importarCsvCatalogo(body.csv);
      return NextResponse.json({ ok: true, criados: r.criados, atualizados: r.atualizados, erros: r.erros, itens: r.itens });
    }
    return NextResponse.json({ error: "ação inválida" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "falha ao salvar" }, { status: 400 });
  }
}
