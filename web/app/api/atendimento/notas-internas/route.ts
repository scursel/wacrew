import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { atendenteDoPedido, conflitoDeConta, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { slugsExistentes } from "@/lib/equipe/identidade";
import { notificarAgente } from "@/lib/equipe/notificacoes-internas";
import { quemAtendeDoPedido } from "@/lib/equipe/quem";
import { lerUsuarios } from "@/lib/equipe/usuarios";
import { adicionarNotaInterna, lerNotasInternas } from "@/lib/notas-internas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const slug = new URL(req.url).searchParams.get("slug")?.trim() ?? "";
    if (!slugValido(slug)) throw new ErroHttp(400, "slug inválido");
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, "não encontrado");
    if (quem.papel === "atendente") exigirChat(await atendenteDoPedido(), slug);
    const [notas, usuarios] = await Promise.all([lerNotasInternas(slug), lerUsuarios()]);
    const equipe = usuarios.filter((u) => u.ativo).map((u) => ({ login: u.login, nome: u.nome }));
    return NextResponse.json({ notas, equipe });
  } catch (e) {
    return respostaDeErro(e);
  }
}

export async function POST(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const body = (await req.json().catch(() => null)) as { slug?: unknown; texto?: unknown; contaEsperada?: unknown } | null;
    const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
    const texto = typeof body?.texto === "string" ? body.texto.trim() : "";
    if (!slugValido(slug)) throw new ErroHttp(400, "slug inválido");
    if (!texto) throw new ErroHttp(400, "slug e texto são obrigatórios");
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, "não encontrado");
    const atendente = quem.papel === "atendente" ? await atendenteDoPedido() : null;
    if (atendente) exigirChat(atendente, slug);
    const conflito = await conflitoDeConta(body?.contaEsperada ?? "", atendente?.usuario);
    if (conflito) return conflito;
    const nota = await adicionarNotaInterna(slug, {
      autor: quem.id,
      autorNome: quem.nome,
      texto,
    });

    const usuarios = await lerUsuarios();
    const loginsAtivos = new Set(usuarios.filter((u) => u.ativo).map((u) => u.login));
    for (const login of nota.mencoes) {
      if (login !== quem.id && loginsAtivos.has(login)) {
        await notificarAgente({
          para: login,
          tipo: "mencao",
          slug,
          de: quem.id,
          deNome: quem.nome,
          texto: nota.texto.slice(0, 140),
        });
      }
    }

    return NextResponse.json({ ok: true, nota });
  } catch (e) {
    return respostaDeErro(e);
  }
}
