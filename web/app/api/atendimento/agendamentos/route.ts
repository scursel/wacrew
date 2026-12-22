import { NextResponse } from "next/server";
import { criarAgendamentoServico, lerAgendamentos } from "@/lib/agendamento";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { normalizarChave, slugDeChave } from "@/lib/linhas";
import { registroDeLinhas } from "@/lib/paths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function chaveDe(corpo: Record<string, unknown>, url?: URL): string {
  const daQuery = url ? (url.searchParams.get("chave") ?? url.searchParams.get("slug") ?? "") : "";
  const doCorpo =
    (typeof corpo.chave === "string" ? corpo.chave : "") ||
    (typeof corpo.slug === "string" ? corpo.slug : "");
  return (daQuery || doCorpo).trim();
}

/** GET ?chave= — agendamentos da conversa liberada. */
export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const bruta = chaveDe({}, new URL(req.url));
    if (!bruta) throw new ErroHttp(400, "chave inválida");
    const chave = normalizarChave(bruta, registroDeLinhas());
    exigirChat(a, chave);
    const todos = await lerAgendamentos();
    const lista = Object.values(todos)
      .filter((x) => x.chave === chave)
      .sort((x, y) => (x.inicio < y.inicio ? -1 : 1));
    return NextResponse.json({ agendamentos: lista });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/** POST {chave, servico, inicio, fim?, veiculoId?} — agenda (Google quando conectado; sempre local). */
export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const corpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const bruta = chaveDe(corpo);
    if (!bruta) throw new ErroHttp(400, "chave inválida");
    const chave = normalizarChave(bruta, registroDeLinhas());
    exigirChat(a, chave);
    const servico = typeof corpo.servico === "string" ? corpo.servico.trim() : "";
    const inicio = typeof corpo.inicio === "string" ? corpo.inicio.trim() : "";
    if (!servico || !inicio || Number.isNaN(Date.parse(inicio))) {
      throw new ErroHttp(400, "servico e inicio (data/hora) são obrigatórios");
    }
    const resultado = await criarAgendamentoServico({
      chave,
      slug: slugDeChave(chave, registroDeLinhas()),
      servico,
      inicio,
      fim: typeof corpo.fim === "string" && corpo.fim.trim() ? corpo.fim.trim() : null,
      veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
      por: a.usuario.login,
    });
    return NextResponse.json({ ok: true, ...resultado });
  } catch (e) {
    return respostaDeErro(e);
  }
}
