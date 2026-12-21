import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chaveDaConversa } from '../config/env.js';
import type { JobEnvio } from './jobs.js';

/**
 * CSAT na resolução, lado do coletor (Feature 7, spec L6):
 *  - `antesDeEnviar`: grava o envio em `.csat-envios.jsonl` (global do painel,
 *    pasta do `.triage.json`) DEPOIS do aceite da fila (nunca antes: recusa do
 *    anti-flood não pode consumir a pesquisa) — dedupe forte contra reenvio;
 *  - `aoMensagemRecebida`: uma resposta do cliente à pergunta aberta (<7 dias)
 *    que é só a nota 1–5 (comentário opcional no mesmo balão) vira registro em
 *    `.csat.jsonl` com agente/departamento da época do envio; fora do padrão é
 *    conversa normal e é ignorada;
 *  - nota até o corte da config (default 2) gera notificação interna ao gestor
 *    (`@dono`) com o slug da conversa.
 * Espelha a leitura/escrita do painel (`web/lib/csat.ts`) sem importar dele:
 * o coletor não importa do painel, o formato do arquivo é o contrato.
 */

export interface EnvioCsatColetor {
  telefoneCanonico: string;
  chave: string;
  slug?: string;
  enviadoEm: string;
  jobId: string;
  respondidoEm?: string;
  nota?: number;
  agente?: string;
  departamentoId?: string;
  linha?: string;
}

export interface CsatColetorDeps {
  dataDir: string;
  /** Linha deste processo; default `principal`. */
  linhaId?: string;
  /** `.triage.json` global do painel: os arquivos de CSAT moram ao lado dele. */
  triageFile?: string;
  agora?: () => number;
  /** Nota de corte do alerta (testes injetam); default lê a config do dono. */
  lerCorte?: () => Promise<number>;
}

const JANELA_RESPOSTA_MS = 7 * 24 * 60 * 60_000;
const CORTE_PADRAO = 2;

/** Resposta do cliente: só a nota 1–5, com comentário opcional no mesmo balão. */
export function parseRespostaCsatColetor(
  texto: string,
): { nota: 1 | 2 | 3 | 4 | 5; comentario?: string } | null {
  const m = /^\s*([1-5])(?![0-9])(?:\s*[.\-–—:)]\s*|\s+|$)([\s\S]*)$/.exec(texto);
  if (!m) return null;
  const nota = Number(m[1]) as 1 | 2 | 3 | 4 | 5;
  const comentario = (m[2] ?? '').trim() || undefined;
  return comentario ? { nota, comentario } : { nota };
}

export class CsatColetor {
  private filaMutacao: Promise<void> = Promise.resolve();

  constructor(private readonly deps: CsatColetorDeps) {}

  private agora(): number {
    return this.deps.agora?.() ?? Date.now();
  }

  private iso(): string {
    return new Date(this.agora()).toISOString();
  }

  /** Pasta global do painel (onde moram triage/csat/notificações). */
  private dirGlobal(): string {
    return this.deps.triageFile ? dirname(this.deps.triageFile) : this.deps.dataDir;
  }

  private arquivoEnvios(): string {
    return join(this.dirGlobal(), '.csat-envios.jsonl');
  }

  private arquivoCsat(): string {
    return join(this.dirGlobal(), '.csat.jsonl');
  }

  private arquivoNotificacoes(): string {
    return join(this.dirGlobal(), '.equipe', 'notificacoes.jsonl');
  }

  private serializar<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.filaMutacao.then(fn, fn);
    this.filaMutacao = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  private async acrescentar(caminho: string, registro: unknown): Promise<void> {
    await mkdir(dirname(caminho), { recursive: true });
    await appendFile(caminho, `${JSON.stringify(registro)}\n`, 'utf8');
  }

  private async lerEnvios(): Promise<EnvioCsatColetor[]> {
    try {
      const raw = await readFile(this.arquivoEnvios(), 'utf8');
      const porJob = new Map<string, EnvioCsatColetor>();
      for (const line of raw.split('\n')) {
        if (!line.trim()) continue;
        try {
          const e = JSON.parse(line) as Partial<EnvioCsatColetor>;
          if (!e || typeof e.jobId !== 'string' || !e.jobId) continue;
          const atual = porJob.get(e.jobId);
          if (atual) {
            if (e.respondidoEm) atual.respondidoEm = e.respondidoEm;
            if (typeof e.nota === 'number') atual.nota = e.nota;
          } else if (
            typeof e.telefoneCanonico === 'string' &&
            e.telefoneCanonico &&
            typeof e.enviadoEm === 'string' &&
            e.enviadoEm
          ) {
            porJob.set(e.jobId, {
              telefoneCanonico: e.telefoneCanonico,
              chave: typeof e.chave === 'string' ? e.chave : '',
              ...(typeof e.slug === 'string' ? { slug: e.slug } : {}),
              enviadoEm: e.enviadoEm,
              jobId: e.jobId,
              ...(typeof e.respondidoEm === 'string' ? { respondidoEm: e.respondidoEm } : {}),
              ...(typeof e.nota === 'number' ? { nota: e.nota } : {}),
              ...(typeof e.agente === 'string' && e.agente ? { agente: e.agente } : {}),
              ...(typeof e.departamentoId === 'string' && e.departamentoId
                ? { departamentoId: e.departamentoId }
                : {}),
              ...(typeof e.linha === 'string' && e.linha ? { linha: e.linha } : {}),
            });
          }
        } catch {
          /* linha inválida */
        }
      }
      return [...porJob.values()].sort((a, b) => b.enviadoEm.localeCompare(a.enviadoEm));
    } catch {
      return [];
    }
  }

  private async corte(): Promise<number> {
    if (this.deps.lerCorte) return this.deps.lerCorte();
    try {
      const raw = JSON.parse(
        await readFile(join(this.dirGlobal(), '.equipe', 'config.json'), 'utf8'),
      ) as { csatNotaBaixaMax?: unknown };
      const n =
        typeof raw.csatNotaBaixaMax === 'number' ? Math.round(raw.csatNotaBaixaMax) : Number.NaN;
      return Number.isFinite(n) && n >= 1 && n <= 5 ? n : CORTE_PADRAO;
    } catch {
      return CORTE_PADRAO;
    }
  }

  /** Logo antes de o Agendador enviar: o envio fica gravado (dedupe forte). */
  async antesDeEnviar(job: JobEnvio): Promise<void> {
    if (job.tipo !== 'csat') return;
    const payload = job.payload ?? {};
    const telefone = typeof payload.telefoneCanonico === 'string' ? payload.telefoneCanonico : '';
    if (!telefone) return;
    await this.serializar(async () => {
      const envio: EnvioCsatColetor = {
        telefoneCanonico: telefone,
        chave: job.chave,
        slug: job.slug,
        enviadoEm: this.iso(),
        jobId: job.id,
        ...(typeof payload.agente === 'string' && payload.agente ? { agente: payload.agente } : {}),
        ...(typeof payload.departamentoId === 'string' && payload.departamentoId
          ? { departamentoId: payload.departamentoId }
          : {}),
        ...(typeof payload.linha === 'string' && payload.linha ? { linha: payload.linha } : {}),
      };
      await this.acrescentar(this.arquivoEnvios(), envio);
    });
  }

  /** Outro envio ao mesmo telefone já saiu depois da criação deste job? */
  rechecar(job: JobEnvio): Promise<string | null> {
    return this.serializar(async () => {
      if (job.tipo !== 'csat') return null;
      const telefone =
        typeof job.payload?.telefoneCanonico === 'string' ? job.payload.telefoneCanonico : '';
      const envios = await this.lerEnvios();
      for (const e of envios) {
        if (e.jobId === job.id) return 'csat_ja_enviado';
        if (telefone && e.telefoneCanonico === telefone && e.enviadoEm > job.criadoEm) {
          return 'csat_ja_perguntado';
        }
      }
      return null;
    });
  }

  /** Mensagem recebida ao vivo (DM): é a resposta da pesquisa aberta? */
  async aoMensagemRecebida(msg: { slug: string; texto: string }): Promise<boolean> {
    const resposta = parseRespostaCsatColetor(msg.texto);
    if (!resposta) return false;
    return this.serializar(async () => {
      const linhaId = this.deps.linhaId ?? 'principal';
      const chave = chaveDaConversa(msg.slug, linhaId);
      const agoraMs = this.agora();
      const envios = await this.lerEnvios();
      const aberto = envios.find((e) => {
        if (e.respondidoEm) return false;
        // O `.csat-envios.jsonl` é global: só a chave completa identifica a linha.
        if (e.chave !== chave) return false;
        const t = Date.parse(e.enviadoEm);
        return Number.isFinite(t) && t <= agoraMs && agoraMs - t <= JANELA_RESPOSTA_MS;
      });
      if (!aberto) return false;

      const em = this.iso();
      await this.acrescentar(this.arquivoCsat(), {
        id: `csat-${randomUUID().slice(0, 8)}`,
        slug: aberto.slug ?? msg.slug,
        nota: resposta.nota,
        ...(resposta.comentario ? { comentario: resposta.comentario } : {}),
        ...(aberto.agente ? { agente: aberto.agente } : {}),
        chave: aberto.chave,
        linha: aberto.linha ?? linhaId,
        ...(aberto.departamentoId ? { departamentoId: aberto.departamentoId } : {}),
        telefoneCanonico: aberto.telefoneCanonico,
        timestamp: em,
      });
      await this.acrescentar(this.arquivoEnvios(), {
        jobId: aberto.jobId,
        respondidoEm: em,
        nota: resposta.nota,
      });

      if (resposta.nota <= (await this.corte())) {
        await this.acrescentar(this.arquivoNotificacoes(), {
          id: `ni-${randomUUID()}`,
          para: '@dono',
          tipo: 'csat',
          slug: aberto.slug ?? msg.slug,
          de: aberto.agente ?? 'csat',
          deNome: 'Avaliação do cliente',
          texto: `Nota ${resposta.nota}/5 na avaliação${resposta.comentario ? `: "${resposta.comentario}"` : ''} — vale retornar para o cliente`,
          timestamp: em,
          lida: false,
        });
      }
      return true;
    });
  }
}
