import { listGroups, readGroupRecords } from "./data";
import { fundirMensagens, slugsIrmaosDeDm } from "./dm-irmaos";
import { lerExpedienteWeb } from "./expediente-web";
import { somarMinutosUteis } from "./expediente-comum";
import { contatosDeIdentidadeDaLinha } from "./equipe/identidade";
import {
  aprovarJob,
  criarJob,
  dispensarJob,
  listarJobs,
  listarJobsDaLinhaEstrito,
  type JobPainel,
} from "./jobs";
import { chaveDe, linhaDeChave, normalizarChave, separarChave, slugDeChave } from "./linhas";
import { registroDeLinhas } from "./paths";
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
  type ItemOrcamento,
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

/** Estados que contam a etapa como já tratada (não recriar na retomada). */
const ETAPA_JA_TRATADA = new Set([
  "aguardando_aprovacao",
  "agendada",
  "enviando",
  "enviada",
  "cancelada",
]);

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

function registroLinhasOuUndefined() {
  try {
    return registroDeLinhas();
  } catch {
    return undefined;
  }
}

/** Resolve mensagens na linha da chave (slug local + irmãos recompostos). */
async function mensagensDoChat(chaveOuSlug: string): Promise<MensagensDoChat> {
  const registro = registroLinhasOuUndefined();
  const { linha, slug: slugLocal } = separarChave(chaveOuSlug, registro);
  const [contatos, grupos] = await Promise.all([
    contatosDeIdentidadeDaLinha(linha),
    listGroups(),
  ]);
  // Só conversas desta linha, sempre em slug local (nunca misturar chave composta).
  const existentes = new Set<string>();
  for (const g of grupos) {
    const chaveGrupo = g.chave ?? g.slug;
    const { linha: linhaG, slug: slugG } = separarChave(chaveGrupo, registro);
    if ((g.linha ?? linhaG) !== linha) continue;
    existentes.add(slugG);
  }
  const irmaosLocais = slugsIrmaosDeDm(slugLocal, contatos, existentes);
  const irmaos = irmaosLocais.map((s) => chaveDe(linha, s, registro));
  const listas = await Promise.all(irmaos.map((s) => readGroupRecords(s)));
  return { irmaos, mensagens: listas.length > 1 ? fundirMensagens(listas) : (listas[0] ?? []) };
}

/** Mesmos itens/valor/veículo → mesma requisição (retomada parcial não duplica). */
function mesmoConteudoPedido(
  reg: OrcamentoRegistro,
  opts: {
    itens?: ItemOrcamento[];
    totalCentavos?: number;
    veiculoId?: string;
  },
): boolean {
  if (opts.veiculoId !== undefined && opts.veiculoId !== reg.veiculoId) return false;
  if (opts.totalCentavos !== undefined && opts.totalCentavos !== reg.totalCentavos) return false;
  if (opts.itens !== undefined) {
    const a = opts.itens;
    const b = reg.itens ?? [];
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      const x = a[i]!;
      const y = b[i]!;
      if (
        x.descricao !== y.descricao ||
        x.qtd !== y.qtd ||
        x.valorCentavos !== y.valorCentavos
      ) {
        return false;
      }
    }
  }
  return true;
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
  const status = reconciliarSemRetorno;
  const rascunho = status(reg, h48Enviada, new Date().toISOString());
  if (!rascunho) return reg;
  // A reconciliação é automática: só aplica se o registro ainda estiver
  // `enviado` no momento da escrita. Decisão manual (aprovado/recusado) vence.
  let resultado: OrcamentoRegistro | null = null;
  await alterarOrcamentos((s) => {
    const atual = s.registros[reg.id];
    if (!atual || atual.status !== "enviado") {
      resultado = atual ?? null;
      return;
    }
    resultado = status(atual, h48Enviada, new Date().toISOString());
    if (resultado) s.registros[reg.id] = resultado;
  });
  return resultado;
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
  const registroLinhas = registroLinhasOuUndefined();
  const chave = normalizarChave(opts.slug, registroLinhas);
  const slugLocal = slugDeChave(chave, registroLinhas);
  const linha = linhaDeChave(chave, registroLinhas);

  // Destino (jid) antes de gravar: falha de conversa vazia não deixa registro órfão.
  const { mensagens } = await mensagensDoChat(chave);
  const jid = (mensagens.find((m) => m.groupJid)?.groupJid ?? "") as string;
  if (!jid) throw new Error("conversa sem mensagens para resolver o destino do follow-up");

  const storeAntes = await lerOrcamentos();
  const ativo = registroAtual(storeAntes, chave);
  // Retomada só em falha parcial (faltam h24/h48). Registro completo → novo.
  // Mesma requisição (mesmos itens/valor/veículo) no parcial não duplica.
  const falhaParcial =
    Boolean(ativo) &&
    ativo!.status === "enviado" &&
    (!ativo!.followups?.h24Em || !ativo!.followups?.h48Em);
  const reusando = falhaParcial && mesmoConteudoPedido(ativo!, opts) ? ativo : null;

  // Leitura estrita ANTES de criar registro/jobs: falha não finge sucesso nem órfão.
  let jobsLinha: JobPainel[];
  try {
    jobsLinha = await listarJobsDaLinhaEstrito(linha);
  } catch (err) {
    const motivo = err instanceof Error ? err.message : "coletor indisponível";
    throw new Error(`não foi possível listar lembretes do orçamento: ${motivo}`);
  }

  const vaiCriarNovo = !reusando;
  const registro =
    reusando ??
    (await criarRegistroOrcamento(chave, {
      por: opts.por,
      agora,
      itens: opts.itens,
      totalCentavos: opts.totalCentavos,
      veiculoId: opts.veiculoId,
    }));

  const [cfg, triage, store] = await Promise.all([
    lerExpedienteWeb(),
    readTriage(),
    lerOrcamentos(),
  ]);
  // Autonomia só pela chave completa desta linha — nunca slugLocal solto
  // (evita herdar triage.autonomo da linha padrão).
  const autonomo = triage.autonomo?.[chave] === true;
  const estado = estadoInicialFollowup(autonomo);
  const texto = textoFollowup(store.config, opts.veiculoNome);
  // Vencimentos faltantes a partir de criadoEm do registro (não do horário da tentativa).
  const baseTempo = new Date(registro.criadoEm);
  const h24Calc = somarMinutosUteis(baseTempo, MIN24H_UTEIS, cfg);
  const h48Calc = somarMinutosUteis(baseTempo, MIN48H_UTEIS, cfg);

  const todosJobs = jobsDoRegistro(jobsLinha, registro.id).filter(
    (j) => j.tipo === "followup-orcamento",
  );

  const etapasFeitas = new Set(
    todosJobs
      .filter((j) => ETAPA_JA_TRATADA.has(j.estado))
      .map((j) => (typeof j.payload?.etapa === "string" ? j.payload.etapa : ""))
      .filter(Boolean),
  );
  const ativos = todosJobs.filter((j) =>
    j.estado === "aguardando_aprovacao" ||
    j.estado === "agendada" ||
    j.estado === "enviando" ||
    j.estado === "enviada",
  );
  const followups: JobPainel[] = [...ativos];

  for (const [etapa, vencimentoCalc] of [
    ["h24", h24Calc],
    ["h48", h48Calc],
  ] as const) {
    if (etapasFeitas.has(etapa)) continue;
    // Preserva vencimento original gravado no registro, se houver.
    const vencimentoIso =
      (etapa === "h24" ? registro.followups?.h24Em : registro.followups?.h48Em) ??
      vencimentoCalc.toISOString();
    followups.push(
      await criarJob({
        tipo: "followup-orcamento",
        chave,
        slug: slugLocal,
        linha,
        jid,
        texto,
        executarEm: vencimentoIso,
        estado,
        payload: { registroId: registro.id, etapa, linha },
      }),
    );
  }
  const h24Em =
    followups.find((j) => j.payload?.etapa === "h24")?.executarEm ??
    registro.followups?.h24Em ??
    h24Calc.toISOString();
  const h48Em =
    followups.find((j) => j.payload?.etapa === "h48")?.executarEm ??
    registro.followups?.h48Em ??
    h48Calc.toISOString();
  await alterarOrcamentos((s) => {
    const r = s.registros[registro.id];
    if (r) {
      r.followups = { ...r.followups, h24Em, h48Em };
      s.registros[registro.id] = r;
    }
  });
  // Orçamento novo substitui o anterior da conversa: seus follow-ups pendentes
  // não podem mais sair depois de um orçamento mais recente.
  if (vaiCriarNovo && ativo && ativo.id !== registro.id) {
    await cancelarFollowupsDoRegistro(ativo.id);
  }
  return { registro: { ...registro, followups: { h24Em, h48Em } }, followups };
}

export async function cancelarFollowupsDoRegistro(registroId: string): Promise<void> {
  const jobs = (await Promise.resolve(listarJobs()).catch(() => [])) ?? [];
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
    chaveAutorizada: opts.slug,
  });
  if (opts.para === "aprovado" || opts.para === "recusado") {
    await cancelarFollowupsDoRegistro(reg.id);
  }
  return reg;
}

export { aprovarJob, dispensarJob };
