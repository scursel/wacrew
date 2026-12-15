import { NextResponse } from "next/server";
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from "@/lib/equipe/acesso";
import { aprovarJob, dispensarJob, listarJobs } from "@/lib/jobs";
import { lerOrcamentos, marcarOrcamento } from "@/lib/orcamentos";
import { normalizarChave } from "@/lib/linhas";
import type { ItemOrcamento, StatusOrcamento } from "@/lib/orcamento-status";
import {
  registrarOrcamentoEnviado,
  resumoCompletoOrcamento,
  transicionarOrcamento,
} from "@/lib/orcamento-servico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_VALIDOS: StatusOrcamento[] = ["enviado", "aprovado", "recusado", "sem_retorno"];

function itensValidos(bruto: unknown): ItemOrcamento[] | undefined | null {
  if (bruto === undefined) return undefined;
  if (!Array.isArray(bruto)) return null;
  const itens: ItemOrcamento[] = [];
  for (const it of bruto) {
    const r = it as { descricao?: unknown; qtd?: unknown; valorCentavos?: unknown };
    if (
      typeof r?.descricao !== "string" ||
      typeof r.qtd !== "number" ||
      !Number.isFinite(r.qtd) ||
      r.qtd <= 0 ||
      typeof r.valorCentavos !== "number" ||
      !Number.isInteger(r.valorCentavos) ||
      r.valorCentavos < 0
    ) {
      return null;
    }
    itens.push({ descricao: r.descricao.trim(), qtd: r.qtd, valorCentavos: r.valorCentavos });
  }
  return itens;
}

function chaveDe(corpo: Record<string, unknown>, url?: URL): string {
  const daQuery = url ? (url.searchParams.get("chave") ?? "") : "";
  const doCorpo =
    (typeof corpo.chave === "string" ? corpo.chave : "") ||
    (typeof corpo.slug === "string" ? corpo.slug : "");
  return (daQuery || doCorpo).trim();
}

/** GET ?chave= — resumo completo (detecção + registro + follow-ups) do chat liberado. */
export async function GET(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const chave = chaveDe({}, new URL(req.url));
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    return NextResponse.json({ slug: chave, ...(await resumoCompletoOrcamento(chave)) });
  } catch (e) {
    return respostaDeErro(e);
  }
}

/**
 * Ações da equipe: {acao:'registrar'|'status'|'followup-aprovar'|'followup-dispensar', chave, …}
 * e o legado {chave, marcado}. Correção de terminal não passa por aqui (só o dono).
 */
export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const corpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
    const chave = chaveDe(corpo);
    if (!chave) throw new ErroHttp(400, "chave inválida");
    exigirChat(a, chave);
    const acao = typeof corpo.acao === "string" ? corpo.acao : "";

    if (acao === "followup-aprovar" || acao === "followup-dispensar") {
      const jobId = typeof corpo.jobId === "string" ? corpo.jobId.trim() : "";
      if (!jobId) throw new ErroHttp(400, "jobId é obrigatório");
      const jobs = await listarJobs();
      const job = jobs.find((j) => j.id === jobId);
      const chaveNorm = normalizarChave(chave);
      if (
        !job ||
        job.tipo !== "followup-orcamento" ||
        (job.chave !== chave && job.chave !== chaveNorm && job.slug !== chave && job.slug !== chaveNorm)
      ) {
        return NextResponse.json({ error: "follow-up não encontrado nesta conversa" }, { status: 404 });
      }
      const registroId = typeof job.payload?.registroId === "string" ? job.payload.registroId : "";
      if (registroId) {
        const store = await lerOrcamentos();
        const reg = store.registros[registroId];
        if (!reg || (reg.chave !== chaveNorm && reg.chave !== chave)) {
          return NextResponse.json({ error: "follow-up não encontrado nesta conversa" }, { status: 404 });
        }
      }
      const atualizado = acao === "followup-aprovar" ? await aprovarJob(jobId) : await dispensarJob(jobId);
      return NextResponse.json({ ok: true, job: atualizado, ...(await resumoCompletoOrcamento(chave)) });
    }

    if (acao === "registrar") {
      const itens = itensValidos(corpo.itens);
      if (itens === null) throw new ErroHttp(400, "itens inválidos (descricao, qtd e valorCentavos)");
      const totalBruto = corpo.totalCentavos;
      const totalCentavos =
        typeof totalBruto === "number" && Number.isInteger(totalBruto) && totalBruto >= 0
          ? totalBruto
          : itens?.length
            ? itens.reduce((acc, it) => acc + Math.round(it.qtd * it.valorCentavos), 0)
            : undefined;
      await registrarOrcamentoEnviado({
        slug: chave,
        por: a.usuario.login,
        itens: itens?.length ? itens : undefined,
        totalCentavos,
        veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
        veiculoNome: typeof corpo.veiculoNome === "string" ? corpo.veiculoNome : null,
      });
      return NextResponse.json({ ok: true, slug: chave, ...(await resumoCompletoOrcamento(chave)) });
    }

    if (acao === "status") {
      const para = corpo.para as StatusOrcamento;
      if (!STATUS_VALIDOS.includes(para) || para === "enviado") {
        throw new ErroHttp(400, "para deve ser aprovado, recusado ou sem_retorno");
      }
      try {
        const registro = await transicionarOrcamento({
          slug: chave,
          registroId: typeof corpo.registroId === "string" ? corpo.registroId : undefined,
          para,
          por: a.usuario.login,
          motivo: typeof corpo.motivo === "string" ? corpo.motivo.trim() || undefined : undefined,
        });
        return NextResponse.json({ ok: true, slug: chave, ...(await resumoCompletoOrcamento(chave)) });
      } catch (e) {
        const msg = e instanceof Error ? e.message : "transição inválida";
        return NextResponse.json({ error: msg }, { status: msg.includes("nenhum orçamento") ? 404 : 409 });
      }
    }

    if (typeof corpo.marcado !== "boolean") {
      throw new ErroHttp(400, "marcado deve ser true ou false");
    }
    await marcarOrcamento(chave, corpo.marcado);
    return NextResponse.json({ ok: true, slug: chave, ...(await resumoCompletoOrcamento(chave)) });
  } catch (e) {
    return respostaDeErro(e);
  }
}
