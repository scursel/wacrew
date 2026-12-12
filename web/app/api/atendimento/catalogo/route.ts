import { NextResponse } from "next/server";
import { lerCatalogo } from "@/lib/catalogo";
import { buscarCatalogo, type ItemCatalogo } from "@/lib/catalogo-busca";
import { atendenteDoPedido, respostaDeErro } from "@/lib/equipe/acesso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Catálogo da equipe: só leitura (itens ativos), com busca opcional `?q=`. Edição é só do dono. */
export async function GET(req: Request) {
  try {
    await atendenteDoPedido();
    const q = new URL(req.url).searchParams.get("q") ?? "";
    const itens = await lerCatalogo();
    const visiveis: ItemCatalogo[] = q.trim() ? buscarCatalogo(itens, q, 50) : itens.filter((i) => i.ativo);
    return NextResponse.json({ itens: visiveis });
  } catch (e) {
    return respostaDeErro(e);
  }
}
