import type { FilaEnvio } from '../humano/fila.js';
import { RecusaEnvio } from '../humano/fila-core.js';
import { logger } from '../logger.js';
import {
  ErroDefinitivo,
  executarEmValido,
  type JobEnvio,
  type JobsStore,
  jobEsgotado,
} from './jobs.js';

/**
 * Agendador dos envios aprováveis (spec L6, infra comum): tick periódico no
 * padrão do Radar que executa jobs `agendada` vencidos pela fila humanizada
 * (origem autocenter, regime de automação, um balão). Antes de cada execução
 * recheca as condições da feature (`rechecar`): string devolvida cancela o
 * job com esse motivo. Recusa do anti-flood/fila reagenda em +1h (máx. 3
 * tentativas na store) e avisa via `aoFalhar` quando esgota.
 */

export interface AgendadorDeps {
  jobs: JobsStore;
  fila: Pick<FilaEnvio, 'enfileirar'>;
  /** null = pode executar; string = cancela com esse motivo. */
  rechecar?(job: JobEnvio): Promise<string | null> | string | null;
  /** Job esgotou as tentativas (estado `falha`): a feature libera o estado dela. */
  aoFalhar?(job: JobEnvio): Promise<void> | void;
  /** Após o aceite da fila (recheque aprovada e envio aceito): a feature grava o que precisa (ex.: envio do CSAT). */
  antesDeEnviar?(job: JobEnvio): Promise<void> | void;
  agora?: () => number;
  intervaloMs?: number;
}

export class Agendador {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private executando = false;

  constructor(private readonly deps: AgendadorDeps) {}

  start(): void {
    this.agendar();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private agendar(): void {
    if (this.stopped) return;
    const intervalo = this.deps.intervaloMs ?? 60_000;
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.agendar());
    }, intervalo);
    this.timer.unref?.();
  }

  async tick(): Promise<void> {
    if (this.executando) return;
    this.executando = true;
    try {
      const agora = this.deps.agora?.() ?? Date.now();
      const vencidos = this.deps.jobs.listar('agendada').filter((j) => {
        const t = Date.parse(j.executarEm);
        // executarEm inválido (NaN) também é elegível: vira falha definitiva em vez de job preso.
        return !Number.isFinite(t) || t <= agora;
      });
      for (const job of vencidos) {
        await this.executar(job);
      }
    } finally {
      this.executando = false;
    }
  }

  private async executar(job: JobEnvio): Promise<void> {
    if (!executarEmValido(job.executarEm)) {
      logger.error(
        { jobId: job.id, tipo: job.tipo, executarEm: job.executarEm },
        'agendador: executarEm inválido, falha definitiva',
      );
      const falhou = await this.deps.jobs.transicionar(job.id, ['agendada'], {
        estado: 'falha',
        motivoCancelamento: 'executarEm_invalido',
      });
      if (falhou) await Promise.resolve(this.deps.aoFalhar?.(job)).catch(() => {});
      return;
    }
    const motivo = this.deps.rechecar ? await this.deps.rechecar(job) : null;
    if (motivo) {
      await this.deps.jobs.transicionar(job.id, ['agendada'], {
        estado: 'cancelada',
        motivoCancelamento: motivo,
      });
      logger.info(
        { jobId: job.id, tipo: job.tipo, motivo },
        'agendador: job cancelado na recheque',
      );
      return;
    }
    // Entre a listagem e aqui, o job pode ter sido dispensado: a transição só
    // sai de `agendada` — dispensado nunca ressuscita para envio.
    const emAndamento = await this.deps.jobs.transicionar(job.id, ['agendada'], {
      estado: 'enviando',
    });
    if (!emAndamento) {
      logger.info({ jobId: job.id, tipo: job.tipo }, 'agendador: job já decidido, nada a enviar');
      return;
    }
    try {
      await this.deps.fila.enfileirar({
        jid: job.jid,
        slug: job.slug,
        texto: job.texto,
        origem: 'autocenter',
        regimeAntiFlood: 'automacao',
        urgencia: 'agora',
        umBalao: true,
      });
      // Enviado à fila: a partir daqui o job NÃO pode voltar para `agendada`
      // (um retry duplicaria o envio). Marcação e transição de estado são
      // best-effort e logam em falha de disco.
      try {
        await this.deps.antesDeEnviar?.(job);
      } catch (err) {
        logger.warn({ err, jobId: job.id }, 'agendador: antesDeEnviar falhou após enfileirar');
      }
      try {
        await this.deps.jobs.transicionar(job.id, ['enviando'], { estado: 'enviada' });
      } catch (err) {
        logger.error(
          { err, jobId: job.id },
          'agendador: falha ao gravar estado enviada após enfileirar',
        );
      }
      return;
    } catch (err) {
      if (err instanceof RecusaEnvio) {
        const atualizado = await this.deps.jobs.registrarRecusa(job.id);
        logger.warn(
          { err, jobId: job.id, tentativas: atualizado?.tentativas },
          'agendador: envio recusado, reagendado',
        );
        if (atualizado && jobEsgotado(atualizado)) await this.deps.aoFalhar?.(job);
        return;
      }
      if (err instanceof ErroDefinitivo) {
        logger.error({ err, jobId: job.id }, 'agendador: erro definitivo ao executar job');
        await this.deps.jobs
          .transicionar(job.id, ['enviando'], { estado: 'falha' })
          .catch(() => {});
        await Promise.resolve(this.deps.aoFalhar?.(job)).catch(() => {});
        return;
      }
      const atualizado = await this.deps.jobs.registrarFalhaTransitoria(job.id);
      logger.warn(
        { err, jobId: job.id, tentativas: atualizado?.tentativas },
        'agendador: erro transitório ao executar job, reagendado com backoff',
      );
      if (atualizado && jobEsgotado(atualizado)) await this.deps.aoFalhar?.(job);
    }
  }
}
