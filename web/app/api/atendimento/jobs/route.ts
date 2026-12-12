import { NextResponse } from "next/server";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { aprovarJob, dispensarJob, listarJobs } from "@/lib/jobs";
import { chaveDe, linhaDeChave, normalizarChave, separarChave } from "@/lib/linhas";
import { registroDeLinhas } from "@/lib/paths";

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
    // F1/F4: posse pela CHAVE COMPLETA — slug puro de job da principal nunca
    // casa com chave da Oficina (e vice-versa).
    const chaveCompleta = normalizarChave(chave, registroDeLinhas());
    const jobs = (await listarJobs("aguardando_aprovacao")).filter((j) => {
      const chaveDoJob = j.chave ? normalizarChave(j.chave, registroDeLinhas()) : chaveDe(j.linha ?? linhaDeChave(j.slug), j.slug);
      return chaveDoJob === chaveCompleta;
    });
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
    // F1: comparação pela chave COMPLETA do job (linha do job + slug puro).
    const registro = registroDeLinhas();
    const chaveCompleta = normalizarChave(chave, registro);
    const encontrado = (await listarJobs()).find((j) => j.id === id);
    const chaveDoEncontrado = encontrado
      ? encontrado.chave
        ? normalizarChave(encontrado.chave, registro)
        : chaveDe(encontrado.linha ?? separarChave(chaveCompleta, registro).linha, encontrado.slug, registro)
      : null;
    if (!encontrado || chaveDoEncontrado !== chaveCompleta) {
      throw new ErroHttp(404, "não encontrado");
    }
    const job =
      body.acao === "aprovar"
        ? encontrado.linha
          ? await aprovarJob(id, undefined, encontrado.linha)
          : await aprovarJob(id)
        : encontrado.linha
          ? await dispensarJob(id, encontrado.linha)
          : await dispensarJob(id);
    return NextResponse.json({ ok: true, job });
  } catch (e) {
    return respostaDeErro(e);
  }
}
