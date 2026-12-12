import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { aprovarJob, dispensarJob } from "@/lib/jobs";
import { marcarOrcamento } from "@/lib/orcamentos";
import type { ItemOrcamento, StatusOrcamento } from "@/lib/orcamento-status";
import {
  registrarOrcamentoEnviado,
  resumoCompletoOrcamento,
  transicionarOrcamento,
} from "@/lib/orcamento-servico";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STATUS_VALIDOS: StatusOrcamento[] = ["enviado", "aprovado", "recusado", "sem_retorno"];

function itensValidos(bruto: unknown): ItemOrcamento[] | null {
  if (bruto === undefined) return undefined as unknown as ItemOrcamento[];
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

/** Resumo completo do chat: detecção + registro de status + follow-ups pendentes. */
export async function GET(req: Request) {
  const slug = new URL(req.url).searchParams.get("slug") ?? "";
  if (!slugValido(slug)) return NextResponse.json({ error: "slug inválido" }, { status: 400 });
  return NextResponse.json({ slug, ...(await resumoCompletoOrcamento(slug)) });
}

/**
 * Ações: legado {slug, marcado} · {acao:'registrar', slug, itens?, totalCentavos?,
 * veiculoId?, veiculoNome?} · {acao:'status', slug|registroId, para, motivo?, correcao?} ·
 * {acao:'followup-aprovar'|'followup-dispensar', jobId}.
 */
export async function POST(req: Request) {
  let corpo: Record<string, unknown>;
  try {
    corpo = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const slug = typeof corpo.slug === "string" ? corpo.slug : "";
  const acao = typeof corpo.acao === "string" ? corpo.acao : "";

  if (acao === "followup-aprovar" || acao === "followup-dispensar") {
    const jobId = typeof corpo.jobId === "string" ? corpo.jobId.trim() : "";
    if (!jobId) return NextResponse.json({ error: "jobId é obrigatório" }, { status: 400 });
    try {
      const job = acao === "followup-aprovar" ? await aprovarJob(jobId) : await dispensarJob(jobId);
      return NextResponse.json({ ok: true, job, ...(await resumoCompletoOrcamento(slugValido(slug) ? slug : job.slug)) });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "falha ao decidir o follow-up" },
        { status: 502 },
      );
    }
  }

  if (!slugValido(slug)) return NextResponse.json({ error: "slug inválido" }, { status: 400 });

  if (acao === "registrar") {
    const itens = itensValidos(corpo.itens);
    if (itens === null) {
      return NextResponse.json({ error: "itens inválidos (descricao, qtd e valorCentavos)" }, { status: 400 });
    }
    const totalBruto = corpo.totalCentavos;
    const totalCentavos =
      typeof totalBruto === "number" && Number.isInteger(totalBruto) && totalBruto >= 0
        ? totalBruto
        : itens?.length
          ? itens.reduce((acc, it) => acc + Math.round(it.qtd * it.valorCentavos), 0)
          : undefined;
    try {
      await registrarOrcamentoEnviado({
        slug,
        por: "@dono",
        itens: itens?.length ? itens : undefined,
        totalCentavos,
        veiculoId: typeof corpo.veiculoId === "string" ? corpo.veiculoId : undefined,
        veiculoNome: typeof corpo.veiculoNome === "string" ? corpo.veiculoNome : null,
      });
      return NextResponse.json({ ok: true, slug, ...(await resumoCompletoOrcamento(slug)) });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "falha ao registrar o orçamento" },
        { status: 502 },
      );
    }
  }

  if (acao === "status") {
    const para = corpo.para as StatusOrcamento;
    if (!STATUS_VALIDOS.includes(para) || para === "enviado") {
      return NextResponse.json({ error: "para deve ser aprovado, recusado ou sem_retorno" }, { status: 400 });
    }
    try {
      const registro = await transicionarOrcamento({
        slug,
        registroId: typeof corpo.registroId === "string" ? corpo.registroId : undefined,
        para,
        por: "@dono",
        motivo: typeof corpo.motivo === "string" ? corpo.motivo.trim() || undefined : undefined,
        correcaoDono: corpo.correcao === true,
      });
      return NextResponse.json({ ok: true, slug, ...(await resumoCompletoOrcamento(slug)) });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "transição inválida";
      return NextResponse.json({ error: msg }, { status: msg.includes("nenhum orçamento") ? 404 : 409 });
    }
  }

  if (typeof corpo.marcado !== "boolean") {
    return NextResponse.json({ error: "marcado deve ser true ou false" }, { status: 400 });
  }
  await marcarOrcamento(slug, corpo.marcado);
  return NextResponse.json({ ok: true, slug, ...(await resumoCompletoOrcamento(slug)) });
}
