import { NextResponse } from "next/server";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { aprovarJob, dispensarJob, listarJobs } from "@/lib/jobs";
import { slugDeChave } from "@/lib/linhas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Espelho dos envios aprováveis para a equipe (spec L6): listar por conversa
 * e aprovar/dispensar só dos chats liberados ao atendente. Aprovar nunca
 * envia na hora — o Agendador do coletor envia pela fila humanizada.
 */
export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const url = new URL(req.url);
    const chave = (url.searchParams.get("chave") ?? url.searchParams.get("slug") ?? "").trim();
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    const jobs = (await listarJobs("aguardando_aprovacao")).filter(
      (j) => j.chave === chave || j.slug === chave,
    );
    return NextResponse.json({ jobs });
  } catch (e) {
    return respostaDeErro(e);
  }
}

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => null)) as {
      id?: unknown;
      acao?: unknown;
      chave?: unknown;
      slug?: unknown;
    } | null;
    const id = typeof body?.id === "string" ? body.id.trim() : "";
    const chave =
      (typeof body?.chave === "string" ? body.chave.trim() : "") ||
      (typeof body?.slug === "string" ? body.slug.trim() : "");
    if (!id || !chave || (body?.acao !== "aprovar" && body?.acao !== "dispensar")) {
      throw new ErroHttp(400, "id, chave e acao (aprovar|dispensar) são obrigatórios");
    }
    exigirChat(a, chave);
    // A posse é do job armazenado, não da chave declarada no corpo: aprovar/dispensar
    // job de outra conversa (mesmo passando uma chave liberada) é 404 sem vazar existência.
    const slugChave = slugDeChave(chave);
    const encontrado = (await listarJobs()).find((j) => j.id === id);
    if (
      !encontrado ||
      (encontrado.chave !== chave && encontrado.chave !== slugChave && encontrado.slug !== chave && encontrado.slug !== slugChave)
    ) {
      throw new ErroHttp(404, "não encontrado");
    }
    const job = body.acao === "aprovar" ? await aprovarJob(id) : await dispensarJob(id);
    return NextResponse.json({ ok: true, job });
  } catch (e) {
    return respostaDeErro(e);
  }
}
