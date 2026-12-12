import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chaveDaConversa } from '../config/env.js';
import {
  type ExpedienteConfig,
  foraDaFaixa,
  lerExpediente,
  proximaAbertura,
} from '../humano/expediente.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import type { JobEnvio, JobsStore } from './jobs.js';

/**
 * Mensagem de ausência / boas-vindas pelo expediente (Feature 3, spec L6).
 *
 * Na mensagem recebida ao vivo (DM ou grupo com watch), fora do horário (e com
 * `avisoAtivo`) ou dentro dele (só com `avisoBoasVindas`), cria UM job por
 * conversa por janela: agendado direto no modo autônomo, aguardando aprovação
 * no modo confirmar. Quem envia é o Agendador pela fila humanizada — aqui só
 * se decide, cria o job e recheca na execução:
 *   - equipe/conta respondeu depois da criação (ou nesta janela) → cancela;
 *   - mensagem nova do CLIENTE não cancela: rajada (detalhes em sequência) é o
 *     caso comum, e o aviso existe justamente para a primeira resposta;
 *   - dispensada/aprovada com a equipe no meio → a janela fica consumida;
 *   - recusa do anti-flood esgota tentativas → `aoFalhar` libera a janela.
 * Desligado por padrão (`avisoAtivo` ausente/false): nada muda no coletor.
 */

interface EntradaJanela {
  em: string;
  texto: string;
  origem: 'automatico' | 'aprovado';
  jobId?: string;
}

interface EstadoSlug {
  porJanela: Record<string, EntradaJanela>;
  ultimoHumanoEm?: string;
  ultimaInboundEm?: string;
}

type EstadoAusencia = Record<string, EstadoSlug>;

export interface AusenciaDeps {
  dataDir: string;
  jobs: JobsStore;
  /** Linha multi-linha deste processo; default `principal`. */
  linhaId?: string;
  /** `.triage.json` global do painel; default o do DATA_DIR. */
  triageFile?: string;
  /** `.team.json` (ids da equipe) global; default o do DATA_DIR. */
  equipeFile?: string;
  agora?: () => number;
  /** Relógio de configuração (testes injetam expediente fixo). */
  lerConfig?: (dataDir: string) => Promise<ExpedienteConfig | null>;
}

function dataNoFuso(instante: Date, timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(instante);
    const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${g('year')}-${g('month')}-${g('day')}`;
  } catch {
    return instante.toISOString().slice(0, 10);
  }
}

export class Ausencia {
  private estado: EstadoAusencia | null = null;
  private filaMutacao: Promise<void> = Promise.resolve();

  constructor(private readonly deps: AusenciaDeps) {}

  private agora(): number {
    return this.deps.agora?.() ?? Date.now();
  }

  private iso(): string {
    return new Date(this.agora()).toISOString();
  }

  private caminhoEstado(): string {
    return join(this.deps.dataDir, '.ausencia-estado.json');
  }

  private caminhoTriage(): string {
    return this.deps.triageFile ?? join(this.deps.dataDir, '.triage.json');
  }

  private async carregar(): Promise<EstadoAusencia> {
    if (this.estado) return this.estado;
    try {
      const raw = JSON.parse(await readFile(this.caminhoEstado(), 'utf8')) as unknown;
      this.estado =
        raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as EstadoAusencia) : {};
    } catch {
      this.estado = {};
    }
    return this.estado;
  }

  /** Só chamar dentro de `serializar` (a cadeia é a exclusão mútua). */
  private persistir(): Promise<void> {
    const snapshot = JSON.parse(JSON.stringify(this.estado ?? {})) as EstadoAusencia;
    return writeJsonAtomicNode(this.caminhoEstado(), snapshot);
  }

  private serializar<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.filaMutacao.then(fn, fn);
    this.filaMutacao = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  private entrada(slug: string, estado: EstadoAusencia): EstadoSlug {
    let e = estado[slug];
    if (!e) {
      e = { porJanela: {} };
      estado[slug] = e;
    }
    e.porJanela ??= {};
    return e;
  }

  /** Janela corrente + texto, ou null quando o aviso não se aplica agora. */
  private janelaETexto(
    instante: Date,
    cfg: ExpedienteConfig,
  ): { janelaId: string; texto: string } | null {
    if (foraDaFaixa(instante, cfg)) {
      const texto = (cfg.recado_fora ?? '').trim();
      if (!texto) return null;
      const abertura = proximaAbertura(instante, cfg);
      const janelaId = `fora:${abertura ? abertura.toISOString() : dataNoFuso(instante, cfg.timezone)}`;
      return { janelaId, texto };
    }
    if (!cfg.avisoBoasVindas) return null;
    const texto = (cfg.recado_dentro ?? '').trim();
    if (!texto) return null;
    return { janelaId: `dentro:${dataNoFuso(instante, cfg.timezone)}`, texto };
  }

  private caminhoEquipe(): string {
    return this.deps.equipeFile ?? join(this.deps.dataDir, '.team.json');
  }

  /** User-parts da equipe (`.team.json`): mensagem deles em grupo não dispara ausência. */
  private async equipeIds(): Promise<Set<string>> {
    try {
      const raw = JSON.parse(await readFile(this.caminhoEquipe(), 'utf8')) as unknown;
      if (!Array.isArray(raw)) return new Set();
      return new Set(
        raw
          .filter((x): x is string => typeof x === 'string')
          .map((s) => s.split('@')[0]?.split(':')[0] ?? ''),
      );
    } catch {
      return new Set();
    }
  }

  /** Registra resposta da equipe: carimba o humano e consome a janela corrente. Só dentro de `serializar`. */
  private async registrarRespostaEquipe(
    estado: EstadoAusencia,
    slug: string,
    cfg: ExpedienteConfig | null,
  ): Promise<void> {
    const entrada = this.entrada(slug, estado);
    entrada.ultimoHumanoEm = this.iso();
    if (cfg) {
      const janela = this.janelaETexto(new Date(this.agora()), cfg);
      if (janela && !entrada.porJanela[janela.janelaId]) {
        entrada.porJanela[janela.janelaId] = {
          em: this.iso(),
          texto: janela.texto,
          origem: 'automatico',
        };
      }
    }
  }

  private async modoAutonomo(slug: string): Promise<boolean> {
    try {
      const raw = JSON.parse(await readFile(this.caminhoTriage(), 'utf8')) as {
        autonomo?: Record<string, boolean>;
      };
      const linhaId = this.deps.linhaId ?? 'principal';
      return raw?.autonomo?.[chaveDaConversa(slug, linhaId)] === true;
    } catch {
      return false;
    }
  }

  /** Mensagem recebida ao vivo (já filtrada: não-histórico, DM ou grupo com watch). */
  async aoMensagemRecebida(msg: { slug: string; jid: string; sender?: string }): Promise<void> {
    await this.serializar(async () => {
      const cfg = this.deps.lerConfig
        ? await this.deps.lerConfig(this.deps.dataDir)
        : await lerExpediente(this.deps.dataDir);
      // Remetente da equipe em grupo (outra conta, não fromMe): é resposta da
      // equipe — consome a janela em vez de disparar o aviso para o grupo.
      if (
        msg.sender &&
        (await this.equipeIds()).has(msg.sender.split('@')[0]?.split(':')[0] ?? '')
      ) {
        const estadoEquipe = await this.carregar();
        await this.registrarRespostaEquipe(estadoEquipe, msg.slug, cfg);
        await this.persistir();
        return;
      }
      if (!cfg?.ativo || !cfg.avisoAtivo) return;
      const instante = new Date(this.agora());
      const janela = this.janelaETexto(instante, cfg);
      if (!janela) return;
      const estado = await this.carregar();
      const entrada = this.entrada(msg.slug, estado);
      entrada.ultimaInboundEm = this.iso();
      if (entrada.porJanela[janela.janelaId]) {
        await this.persistir();
        return;
      }
      const autonomo = await this.modoAutonomo(msg.slug);
      const job = await this.deps.jobs.criar({
        tipo: 'ausencia',
        chave: chaveDaConversa(msg.slug, this.deps.linhaId ?? 'principal'),
        slug: msg.slug,
        jid: msg.jid,
        texto: janela.texto,
        executarEm: this.iso(),
        estado: autonomo ? 'agendada' : 'aguardando_aprovacao',
        criadoPor: 'ausencia',
        payload: { janelaId: janela.janelaId },
      });
      entrada.porJanela[janela.janelaId] = {
        em: this.iso(),
        texto: janela.texto,
        origem: autonomo ? 'automatico' : 'aprovado',
        jobId: job.id,
      };
      await this.persistir();
    });
  }

  /** Eco de resposta manual (celular/web/painel) da própria conta neste chat. */
  async aoMensagemDaEquipe(slug: string): Promise<void> {
    await this.serializar(async () => {
      const estado = await this.carregar();
      const cfg = this.deps.lerConfig
        ? await this.deps.lerConfig(this.deps.dataDir)
        : await lerExpediente(this.deps.dataDir);
      await this.registrarRespostaEquipe(estado, slug, cfg);
      await this.persistir();
    });
  }

  private ultimoPersistidoEm = new Map<string, number>();

  /**
   * Registra inbound para a recheque dos follow-ups (Feature 4): roda sempre,
   * mesmo com o aviso desligado. Persiste no máximo 1×/min por conversa.
   */
  async registrarInbound(slug: string): Promise<void> {
    await this.serializar(async () => {
      const estado = await this.carregar();
      const entrada = this.entrada(slug, estado);
      entrada.ultimaInboundEm = this.iso();
      const ultimo = this.ultimoPersistidoEm.get(slug) ?? 0;
      if (this.agora() - ultimo >= 60_000) {
        this.ultimoPersistidoEm.set(slug, this.agora());
        await this.persistir();
      }
    });
  }

  /** Último inbound conhecido (memória+disco), ou null. */
  async ultimoInboundEm(slug: string): Promise<string | null> {
    const estado = await this.carregar();
    return estado[slug]?.ultimaInboundEm ?? null;
  }

  /** Recheque do Agendador antes de executar: string = cancela com esse motivo. */
  rechecar(job: JobEnvio): Promise<string | null> {
    return this.serializar(async () => {
      const cfg = this.deps.lerConfig
        ? await this.deps.lerConfig(this.deps.dataDir)
        : await lerExpediente(this.deps.dataDir);
      if (!cfg?.ativo || !cfg.avisoAtivo) return 'aviso_desligado';
      const janelaIdJob = (job.payload?.janelaId as string | undefined) ?? '';
      const vigente = this.janelaETexto(new Date(this.agora()), cfg);
      if (!vigente || vigente.janelaId !== janelaIdJob) return 'janela_expirou';
      const estado = await this.carregar();
      const entrada = estado[job.slug];
      if (entrada?.ultimoHumanoEm && entrada.ultimoHumanoEm > job.criadoEm) {
        return 'equipe_respondeu';
      }
      // Mensagem nova do cliente NÃO cancela: rajada é o fluxo normal e o aviso
      // existe para a primeira resposta — cancelar nela esvazia a feature.
      const marca = janelaIdJob ? entrada?.porJanela[janelaIdJob] : undefined;
      if (!marca || (marca.jobId && marca.jobId !== job.id)) return 'janela_consumida';
      return null;
    });
  }

  /** Job esgotou as tentativas: libera a janela para a próxima mensagem recebida. */
  async aoFalhar(job: JobEnvio): Promise<void> {
    await this.serializar(async () => {
      const estado = await this.carregar();
      const entrada = estado[job.slug];
      const janelaId = job.payload?.janelaId as string | undefined;
      if (entrada && janelaId && entrada.porJanela[janelaId]?.jobId === job.id) {
        delete entrada.porJanela[janelaId];
        await this.persistir();
      }
    });
  }

  /** Dispensado no painel: a janela fica consumida (a marca da criação já existe). */
  async aoJobDispensar(job: JobEnvio): Promise<void> {
    await this.serializar(async () => {
      if (job.tipo !== 'ausencia') return;
      const estado = await this.carregar();
      const entrada = this.entrada(job.slug, estado);
      const janelaId = (job.payload?.janelaId as string | undefined) ?? '';
      if (janelaId && !entrada.porJanela[janelaId]) {
        entrada.porJanela[janelaId] = {
          em: this.iso(),
          texto: job.texto,
          origem: 'aprovado',
          jobId: job.id,
        };
        await this.persistir();
      }
    });
  }
}
