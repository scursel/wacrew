import { buildContacts } from "./contacts";
import { listGroups, readGroupRecords } from "./data";
import { fundirMensagens, slugsIrmaosDeDm } from "./dm-irmaos";
import { lerExpedienteWeb } from "./expediente-web";
import { somarMinutosUteis } from "./expediente-comum";
import { aprovarJob, criarJob, dispensarJob, listarJobs, type JobPainel } from "./jobs";
import {
  alterarOrcamentos,
  criarRegistroOrcamento,
  lerOrcamentos,
  registroAtual,
  resumirOrcamentos,
  textoFollowup,
  transicionarRegistroOrcamento,
  type ResumoOrcamentos,
} from "./orcamentos";
import {
  estadoInicialFollowup,
  reconciliarSemRetorno,
  type OrcamentoRegistro,
  type StatusOrcamento,
} from "./orcamento-status";
import { readTriage } from "./triage";

/**
 * Serviço de orçamento com status + follow-ups (Feature 4): cria o registro
 * `enviado`, agenda os follow-ups de 24h/48h ÚTEIS como jobs do coletor
 * (nunca saem sozinhos no modo confirmar — nascem aguardando aprovação),
 * cancela os pendentes ao mudar para aprovado/recusado e reconcilia o
 * `sem_retorno` automático quando o h48 já saiu sem resposta.
 */

const MIN24H_UTEIS = 1440;
const MIN48H_UTEIS = 2880;

export interface ResumoOrcamentoCompleto extends ResumoOrcamentos {
  registro: OrcamentoRegistro | null;
  /** Detecção textual/manual sem registro estruturado (vira rascunho a confirmar). */
  deteccaoSemRegistro: boolean;
  /** Cliente escreveu depois do envio registrado (sugestão de status na UI). */
  clienteRespondeuAposEnvio: boolean;
  followups: JobPainel[];
}

interface MensagensDoChat {
  mensagens: Awaited<ReturnType<typeof readGroupRecords>>;
  irmaos: string[];
}

async function mensagensDoChat(slug: string): Promise<MensagensDoChat> {
  const [contatos, grupos] = await Promise.all([buildContacts(), listGroups()]);
  const irmaos = slugsIrmaosDeDm(slug, contatos, new Set(grupos.map((g) => g.slug)));
  const listas = await Promise.all(irmaos.map((s) => readGroupRecords(s)));
  return { irmaos, mensagens: listas.length > 1 ? fundirMensagens(listas) : (listas[0] ?? []) };
}

function jobsDoRegistro(jobs: JobPainel[], registroId: string): JobPainel[] {
  return jobs.filter((j) => j.payload?.registroId === registroId);
}

/** Persiste o sem_retorno automático quando o h48 já saiu sem resposta do cliente. */
async function reconciliar(store: Awaited<ReturnType<typeof lerOrcamentos>>, chave: string): Promise<OrcamentoRegistro | null> {
  const reg = registroAtual(store, chave);
  if (!reg || reg.status !== "enviado") return reg;
  const jobs = await listarJobs();
  const h48Enviada = jobsDoRegistro(jobs, reg.id).some(
    (j) => j.payload?.etapa === "h48" && j.estado === "enviada",
  );
  const reconciliado = reconciliarSemRetorno(reg, h48Enviada, new Date().toISOString());
  if (!reconciliado) return reg;
  await alterarOrcamentos((s) => {
    s.registros[reg.id] = reconciliado;
  });
  return reconciliado;
}

export async function resumoCompletoOrcamento(slug: string): Promise<ResumoOrcamentoCompleto> {
  const [{ irmaos, mensagens }, store] = await Promise.all([
    mensagensDoChat(slug),
    lerOrcamentos(),
  ]);
  const resumo = resumirOrcamentos(irmaos, mensagens, store);
  let reg = registroAtual(store, slug);
  if (reg) reg = await reconciliar(store, slug);
  const jobs = reg ? await listarJobs() : [];
  const ultimoInbound = mensagens
    .filter((m) => !m.fromMe)
    .reduce((acc, m) => (m.timestamp > acc ? m.timestamp : acc), "");
  return {
    ...resumo,
    registro: reg,
    deteccaoSemRegistro: Boolean(resumo.total > 0 && !reg),
    clienteRespondeuAposEnvio: Boolean(reg && ultimoInbound && ultimoInbound > reg.criadoEm),
    followups: reg ? jobsDoRegistro(jobs, reg.id) : [],
  };
}

export async function registrarOrcamentoEnviado(opts: {
  slug: string;
  por: string;
  itens?: OrcamentoRegistro["itens"];
  totalCentavos?: number;
  veiculoId?: string;
  veiculoNome?: string | null;
  agora?: Date;
}): Promise<{ registro: OrcamentoRegistro; followups: JobPainel[] }> {
  const agora = opts.agora ?? new Date();
  const registro = await criarRegistroOrcamento(opts.slug, {
    por: opts.por,
    agora,
    itens: opts.itens,
    totalCentavos: opts.totalCentavos,
    veiculoId: opts.veiculoId,
  });
  const { mensagens } = await mensagensDoChat(opts.slug);
  const jid = (mensagens.find((m) => m.groupJid)?.groupJid ?? "") as string;
  if (!jid) throw new Error("conversa sem mensagens para resolver o destino do follow-up");

  const [cfg, triage, store] = await Promise.all([
    lerExpedienteWeb(),
    readTriage(),
    lerOrcamentos(),
  ]);
const autonomo = triage.autonomo?.[opts.slug] === true;
  const estado = estadoInicialFollowup(autonomo);
  const texto = textoFollowup(store.config, opts.veiculoNome);
  const h24 = somarMinutosUteis(agora, MIN24H_UTEIS, cfg);
  const h48 = somarMinutosUteis(agora, MIN48H_UTEIS, cfg);
  const followups: JobPainel[] = [];
  for (const [etapa, vencimento] of [
    ["h24", h24],
    ["h48", h48],
  ] as const) {
    followups.push(
      await criarJob({
        tipo: "followup-orcamento",
        chave: opts.slug,
        slug: opts.slug,
        jid,
        texto,
        executarEm: vencimento.toISOString(),
        estado,
        payload: { registroId: registro.id, etapa },
      }),
    );
  }
  await alterarOrcamentos((s) => {
    const r = s.registros[registro.id];
    if (r) {
      r.followups = { ...r.followups, h24Em: h24.toISOString(), h48Em: h48.toISOString() };
      s.registros[registro.id] = r;
    }
  });
  return { registro: { ...registro, followups: { h24Em: h24.toISOString(), h48Em: h48.toISOString() } }, followups };
}

export async function cancelarFollowupsDoRegistro(registroId: string): Promise<void> {
  const jobs = await listarJobs();
  for (const job of jobsDoRegistro(jobs, registroId)) {
    if (job.estado === "agendada" || job.estado === "aguardando_aprovacao") {
      await dispensarJob(job.id).catch(() => {});
    }
  }
}

export async function transicionarOrcamento(opts: {
  slug: string;
  registroId?: string;
  para: StatusOrcamento;
  por: string;
  motivo?: string;
  correcaoDono?: boolean;
}): Promise<OrcamentoRegistro> {
  const reg = await transicionarRegistroOrcamento(opts.registroId ?? opts.slug, opts.para, {
    por: opts.por,
    motivo: opts.motivo,
    agoraIso: new Date().toISOString(),
    correcaoDono: opts.correcaoDono,
  });
  if (opts.para === "aprovado" || opts.para === "recusado") {
    await cancelarFollowupsDoRegistro(reg.id);
  }
  return reg;
}

export { aprovarJob, dispensarJob };
