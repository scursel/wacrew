import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';

/**
 * Infra de envios agendáveis/aprováveis do coletor (spec L6, "infra comum"):
 * a ausência/boas-vindas (Feature 3) e os follow-ups futuros nascem como Job,
 * ficam aguardando aprovação (modo confirmar) ou agendados (autônomo), e só
 * saem pela fila humanizada via Agendador — o painel nunca envia direto.
 * Persistido em `.jobs.json` no DATA_DIR da linha, escrita atômica.
 */

export type TipoJob = 'ausencia' | 'followup-orcamento' | 'csat' | 'posvenda' | 'agendamento';

export type EstadoJob =
  | 'aguardando_aprovacao'
  | 'agendada'
  | 'enviando'
  | 'enviada'
  | 'cancelada'
  | 'falha';

export interface JobEnvio {
  id: string;
  tipo: TipoJob;
  /** Chave de conversa (composta na multi-linha; slug puro na principal). */
  chave: string;
  slug: string;
  jid: string;
  texto: string;
  /** ISO: quando pode executar (aprovação põe para agora). */
  executarEm: string;
  estado: EstadoJob;
  motivoCancelamento?: string;
  criadoEm: string;
  criadoPor: string;
  aprovadoEm?: string;
  tentativas: number;
  payload?: Record<string, unknown>;
}

export interface NovoJob {
  tipo: TipoJob;
  chave: string;
  slug: string;
  jid: string;
  texto: string;
  executarEm: string;
  estado?: EstadoJob;
  criadoPor?: string;
  payload?: Record<string, unknown>;
}

const MAX_TENTATIVAS = 3;
const BACKOFF_BASE_MS = 60_000;

/** Erro classificado como definitivo: o agendador não tenta de novo. */
export class ErroDefinitivo extends Error {
  override name = 'ErroDefinitivo';
}

/** `executarEm` precisa ser uma data ISO/parseável (NaN deixaria o job preso para sempre). */
export function executarEmValido(valor: string): boolean {
  return Number.isFinite(Date.parse(valor));
}

export interface JobsStoreOpcoes {
  /**
   * Chamado para cada job que `carregar()` marca como `falha` (estado incerto
   * após reinício). O wiring fica fora do store (ex.: `ausencia.aoFalhar`)
   * para liberar janela consumida por job de ausência.
   */
  aoFalhar?: (job: JobEnvio) => Promise<void> | void;
}

export class JobsStore {
  private jobs: JobEnvio[] = [];
  private filaEscrita: Promise<void> = Promise.resolve();
  private readonly caminho: string;

  constructor(
    dataDir: string,
    private readonly agora: () => number = () => Date.now(),
    private readonly opcoes: JobsStoreOpcoes = {},
  ) {
    this.caminho = join(dataDir, '.jobs.json');
  }

  async carregar(): Promise<void> {
    try {
      const raw = JSON.parse(await readFile(this.caminho, 'utf8')) as unknown;
      this.jobs = Array.isArray(raw)
        ? raw.filter((j): j is JobEnvio => !!j && typeof j === 'object' && 'id' in j)
        : [];
    } catch {
      this.jobs = [];
    }
    // Crash entre marcar 'enviando' e concluir: o job está em estado INCERTO —
    // pode ter sido aceito pela fila e a gravação de `enviada` pode ter falhado
    // no disco. Reagendar reenviaria (duplicata pós-restart, fora da trava de
    // 30min da fila); então vira falha terminal e o operador decide.
    const falhados: JobEnvio[] = [];
    for (const j of this.jobs) {
      if (j.estado === 'enviando') {
        j.estado = 'falha';
        j.motivoCancelamento = 'estado_incerto_apos_reinicio';
        falhados.push(j);
      }
    }
    if (falhados.length > 0) await this.persistir();
    for (const j of falhados) {
      logger.warn(
        { jobId: j.id, tipo: j.tipo, slug: j.slug },
        'jobs: enviando órfão após reinício marcado como falha (estado_incerto_apos_reinicio)',
      );
      if (!this.opcoes.aoFalhar) continue;
      try {
        await this.opcoes.aoFalhar({ ...j });
      } catch (err) {
        logger.error(
          { err, jobId: j.id, tipo: j.tipo, slug: j.slug },
          'jobs: aoFalhar falhou para job marcado como falha no carregar',
        );
      }
    }
  }

  private persistir(): Promise<void> {
    const snapshot = this.jobs.map((j) => ({ ...j }));
    const caminho = this.caminho;
    const next = this.filaEscrita.then(async () => {
      await writeJsonAtomicNode(caminho, snapshot);
    });
    this.filaEscrita = next.catch(() => {});
    return next;
  }

  async criar(novo: NovoJob): Promise<JobEnvio> {
    if (!executarEmValido(novo.executarEm)) {
      throw new Error(`executarEm inválido: ${String(novo.executarEm)}`);
    }
    const job: JobEnvio = {
      id: randomUUID(),
      tipo: novo.tipo,
      chave: novo.chave,
      slug: novo.slug,
      jid: novo.jid,
      texto: novo.texto,
      executarEm: novo.executarEm,
      estado: novo.estado ?? 'aguardando_aprovacao',
      criadoEm: new Date(this.agora()).toISOString(),
      criadoPor: novo.criadoPor ?? 'coletor',
      tentativas: 0,
      ...(novo.payload ? { payload: novo.payload } : {}),
    };
    this.jobs.push(job);
    await this.persistir();
    return { ...job };
  }

  buscar(id: string): JobEnvio | undefined {
    const j = this.jobs.find((x) => x.id === id);
    return j ? { ...j } : undefined;
  }

  listar(estado?: EstadoJob): JobEnvio[] {
    return this.jobs.filter((j) => !estado || j.estado === estado).map((j) => ({ ...j }));
  }

  async aprovar(id: string, executarEm?: string): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j || j.estado !== 'aguardando_aprovacao') return null;
    j.estado = 'agendada';
    // Quem aprova pode adiar para a próxima abertura do expediente (pós-venda).
    const quando = executarEm?.trim() ? executarEm.trim() : new Date(this.agora()).toISOString();
    if (!executarEmValido(quando)) throw new Error(`executarEm inválido: ${quando}`);
    j.executarEm = quando;
    j.aprovadoEm = new Date(this.agora()).toISOString();
    await this.persistir();
    return { ...j };
  }

  async dispensar(id: string, motivo = 'dispensado'): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j || (j.estado !== 'aguardando_aprovacao' && j.estado !== 'agendada')) return null;
    j.estado = 'cancelada';
    j.motivoCancelamento = motivo;
    await this.persistir();
    return { ...j };
  }

  async marcar(id: string, patch: Partial<Omit<JobEnvio, 'id'>>): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j) return null;
    Object.assign(j, patch);
    await this.persistir();
    return { ...j };
  }

  /**
   * Transição condicionada ao estado atual (check-and-set síncrono antes do await):
   * devolve null sem tocar no job quando ele já saiu dos estados esperados — é o que
   * impede um tick em andamento de ressuscitar um job dispensado no meio do caminho.
   */
  async transicionar(
    id: string,
    de: EstadoJob[],
    patch: Partial<Omit<JobEnvio, 'id'>>,
  ): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j || !de.includes(j.estado)) return null;
    Object.assign(j, patch);
    await this.persistir();
    return { ...j };
  }

  /** Recusa do anti-flood/fila: reagenda em +1h até o teto de tentativas virar falha visível. Só vale a partir de `enviando` — recusa sobre job já decidido não o ressuscita. */
  async registrarRecusa(id: string): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j) return null;
    if (j.estado !== 'enviando') return { ...j };
    j.tentativas += 1;
    if (j.tentativas >= MAX_TENTATIVAS) {
      j.estado = 'falha';
    } else {
      j.estado = 'agendada';
      j.executarEm = new Date(this.agora() + 60 * 60_000).toISOString();
    }
    await this.persistir();
    return { ...j };
  }

  /** Erro transitório (rede/fila) ao executar o envio: retry com backoff exponencial até o teto. Só vale a partir de `enviando`. */
  async registrarFalhaTransitoria(id: string): Promise<JobEnvio | null> {
    const j = this.jobs.find((x) => x.id === id);
    if (!j) return null;
    if (j.estado !== 'enviando') return { ...j };
    j.tentativas += 1;
    if (j.tentativas >= MAX_TENTATIVAS) {
      j.estado = 'falha';
    } else {
      j.estado = 'agendada';
      const backoff = BACKOFF_BASE_MS * 2 ** (j.tentativas - 1);
      j.executarEm = new Date(this.agora() + backoff).toISOString();
    }
    await this.persistir();
    return { ...j };
  }
}

/** Teve o teto de tentativas atingido no reagendamento? (o chamador decide limpar estado) */
export function jobEsgotado(job: JobEnvio): boolean {
  return job.estado === 'falha';
}
