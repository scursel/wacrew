import { NextResponse } from "next/server";
import { buildContacts } from "@/lib/contacts";
import { lerContatosCrm, salvarContatoCrm } from "@/lib/contatos-crm";
import { slugsIrmaosDeDm } from "@/lib/dm-irmaos";
import { destinoDaChave } from "@/lib/equipe/destino";
import { lerExpedienteWeb } from "@/lib/expediente-web";
import { aprovarJob, criarJob, dispensarJob, listarJobs } from "@/lib/jobs";
import {
  dentroDoHorario,
  proximaAberturaIso,
  textoPosVenda,
  vencendoEstaSemana,
  type ItemPosVenda,
} from "@/lib/posvenda";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Pós-venda aprovável (Feature A): lista "vencendo esta semana" da ficha,
 * prepara o lembrete como job (sempre aguardando aprovação — nunca sai
 * sozinho, nem no autônomo), aprova um a um respeitando o expediente e
 * registra o opt-out manual. Envio é sempre 1-a-1 pela fila do coletor.
 */
export async function GET() {
  const [crm, cfg, jobs, contacts] = await Promise.all([
    lerContatosCrm(),
    lerExpedienteWeb(),
    listarJobs(),
    buildContacts().catch(() => null),
  ]);
  const itens = vencendoEstaSemana(crm, Date.now(), cfg.timezone, contacts ?? undefined).map((item) => {
    const pendente = jobs.find(
      (j) =>
        j.tipo === "posvenda" &&
        (j.estado === "aguardando_aprovacao" || j.estado === "agendada") &&
        j.payload?.contatoId === item.contatoId &&
        j.payload?.veiculoId === item.veiculoId,
    );
    return { ...item, textoSugerido: textoPosVenda(item), jobPendenteId: pendente?.id ?? null, jobPendenteEstado: pendente?.estado ?? null };
  });
  return NextResponse.json({ itens });
}

export async function POST(req: Request) {
  const corpo = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const acao = typeof corpo.acao === "string" ? corpo.acao : "";

  if (acao === "preparar") {
    const contatoId = typeof corpo.contatoId === "string" ? corpo.contatoId.trim() : "";
    const veiculoId = typeof corpo.veiculoId === "string" ? corpo.veiculoId.trim() : "";
    if (!contatoId) return NextResponse.json({ error: "contatoId é obrigatório" }, { status: 400 });
    const [crm, cfg, contacts] = await Promise.all([
      lerContatosCrm(),
      lerExpedienteWeb(),
      buildContacts().catch(() => null),
    ]);
    const item: ItemPosVenda | undefined = vencendoEstaSemana(crm, Date.now(), cfg.timezone, contacts ?? undefined).find(
      (i) => i.contatoId === contatoId && (!veiculoId || i.veiculoId === veiculoId),
    );
    if (!item) {
      return NextResponse.json({ error: "contato fora da lista de vencendo esta semana" }, { status: 404 });
    }
    const jid = await destinoDaChave(contatoId).catch(() => null);
    if (!jid) return NextResponse.json({ error: "não achei o destino deste cliente" }, { status: 409 });
    // Já preparado (dupla execução, retry): devolve o pendente em vez de duplicar.
    const pendente = (await listarJobs()).find(
      (j) =>
        j.tipo === "posvenda" &&
        (j.estado === "aguardando_aprovacao" || j.estado === "agendada") &&
        j.payload?.contatoId === contatoId &&
        j.payload?.veiculoId === item.veiculoId,
    );
    if (pendente) return NextResponse.json({ ok: true, job: pendente });
    const texto =
      typeof corpo.texto === "string" && corpo.texto.trim() ? corpo.texto.trim() : textoPosVenda(item);
    const criado = await criarJob({
      tipo: "posvenda",
      chave: contatoId,
      slug: contatoId,
      jid,
      texto,
      executarEm: new Date().toISOString(),
      estado: "aguardando_aprovacao",
      payload: { contatoId, veiculoId: item.veiculoId, servico: item.servico },
    });
    return NextResponse.json({ ok: true, job: criado });
  }

  if (acao === "aprovar") {
    const jobId = typeof corpo.jobId === "string" ? corpo.jobId.trim() : "";
    if (!jobId) return NextResponse.json({ error: "jobId é obrigatório" }, { status: 400 });
    const cfg = await lerExpedienteWeb();
    const agora = new Date();
    const executarEm = dentroDoHorario(agora, cfg) ? undefined : proximaAberturaIso(agora, cfg);
    try {
      const job = await aprovarJob(jobId, executarEm);
      return NextResponse.json({ ok: true, job });
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : "falha ao aprovar o lembrete" },
        { status: 502 },
      );
    }
  }

  if (acao === "optout") {
    const contatoId = typeof corpo.contatoId === "string" ? corpo.contatoId.trim() : "";
    if (!contatoId) return NextResponse.json({ error: "contatoId é obrigatório" }, { status: 400 });
    const [crm, contacts] = await Promise.all([lerContatosCrm(), buildContacts().catch(() => null)]);
    const contato = crm[contatoId];
    if (!contato) return NextResponse.json({ error: "contato não encontrado" }, { status: 404 });
    const agora = new Date().toISOString();
    // SAIR numa ficha vale para os irmãos LID/telefone da mesma linha.
    const irmaos = contacts
      ? slugsIrmaosDeDm(contatoId, contacts, new Set(Object.keys(crm))).filter((c) => c in crm)
      : [];
    const alvos = new Set<string>([contatoId, ...irmaos]);
    for (const alvo of alvos) {
      const reg = crm[alvo];
      if (reg && !reg.posVendaOptOutEm) {
        await salvarContatoCrm({ ...reg, posVendaOptOutEm: agora });
      }
    }
    const jobs = await listarJobs();
    for (const j of jobs) {
      if (
        j.tipo === "posvenda" &&
        typeof j.payload?.contatoId === "string" &&
        alvos.has(j.payload.contatoId) &&
        (j.estado === "aguardando_aprovacao" || j.estado === "agendada")
      ) {
        await dispensarJob(j.id).catch(() => {});
      }
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "ação inválida" }, { status: 400 });
}
