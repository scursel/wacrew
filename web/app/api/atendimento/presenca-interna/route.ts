import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { chaveCanonicoDaConversa } from "@/lib/equipe/chave-conversa";
import { slugsExistentes } from "@/lib/equipe/identidade";
import { atualizarPresencaInterna, lerPresencaInterna, type EstadoPresencaInterna } from "@/lib/equipe/presenca-interna";
import { quemAtendeDoPedido } from "@/lib/equipe/quem";

export const runtime = "nodejs";

/** Selo anti-colisão do cabeçalho: quem mais está nesta conversa agora (sem registrar presença). */
export async function GET(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const slug = new URL(req.url).searchParams.get("slug")?.trim() ?? "";
    if (!slugValido(slug)) throw new ErroHttp(400, "slug inválido");
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, "não encontrado");
    if (quem.papel === "atendente") exigirChat(await atendenteDoPedido(), slug);
    // Sala pela chave canônica: DM partida (telefone × LID) é uma conversa só.
    const canonico = await chaveCanonicoDaConversa(slug).catch(() => slug);
    return NextResponse.json({ ok: true, outros: lerPresencaInterna(canonico, quem.id) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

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
    const canonico = await chaveCanonicoDaConversa(slug).catch(() => slug);
    const outros = atualizarPresencaInterna(
      canonico,
      { login: quem.id, nome: quem.nome },
      estado as EstadoPresencaInterna,
    );
    return NextResponse.json({ ok: true, outros });
  } catch (e) {
    return respostaDeErro(e);
  }
}
