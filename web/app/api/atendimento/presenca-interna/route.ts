import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { slugsExistentes } from "@/lib/equipe/identidade";
import { atualizarPresencaInterna, type EstadoPresencaInterna } from "@/lib/equipe/presenca-interna";
import { quemAtendeDoPedido } from "@/lib/equipe/quem";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const body = (await req.json().catch(() => null)) as { slug?: unknown; estado?: unknown } | null;
    const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
    const estado = body?.estado;
    if (!slugValido(slug) || (estado !== "vendo" && estado !== "digitando" && estado !== "saindo")) {
      throw new ErroHttp(400, "slug e estado válidos são obrigatórios");
    }
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, "não encontrado");
    if (quem.papel === "atendente") exigirChat(await atendenteDoPedido(), slug);
    const outros = atualizarPresencaInterna(
      slug,
      { login: quem.id, nome: quem.nome },
      estado as EstadoPresencaInterna,
    );
    return NextResponse.json({ ok: true, outros });
  } catch (e) {
    return respostaDeErro(e);
  }
}
