import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chaveDaConversa } from '../config/env.js';
import { type ExpedienteConfig, lerExpediente, minutosUteisEntre } from '../humano/expediente.js';
import { logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import { ehNomeLegivel, formatarFone } from './radar-core.js';

/**
 * Vigia de SLA de primeira resposta por departamento (Feature 6): a cada
 * minuto varre os chats da linha, mede a espera em minutos ÚTEIS (dentro do
 * expediente) contra a meta do departamento da conversa e avisa uma vez em
 * 80% e uma vez em 100% — notificação interna para o responsável (ou o
 * primeiro membro online do departamento, ou o dono). Adiada, silenciada,
 * resolvida e sem-meta ficam de fora; fora do expediente a espera não corre.
 * Padrão de serviço periódico igual ao do Radar.
 */

export interface SlaVigiaDeps {
  dataDir: string;
  /** Linha multi-linha deste processo; default `principal` (chave = slug puro). */
  linhaId?: string;
  /** Arquivos globais do painel (multi-linha); default: `.equipe/` ao lado do triage. */
  triageFile?: string;
  atribuicoesFile?: string;
  departamentosFile?: string;
  disponibilidadeFile?: string;
  notificacoesFile?: string;
  /** Login do dono (destinatário de reserva); default `PANEL_USER` do ambiente. */
  donoLogin?: string | null;
  phoneOf?: (userPart: string) => string | null;
  /** Relógio injetável (testes); default Date.now(). */
  agora?: () => number;
}

export interface SlaVigiaResumo {
  executadoEm: string;
  alertas: number;
}

interface EstadoAlerta {
  a80Em?: string;
  a100Em?: string;
}

type EstadoSla = Record<string, EstadoAlerta>;

interface DepartamentoMin {
  id: string;
  nome: string;
  membros: string[];
  metaPrimeiraRespostaMin?: number;
}

interface AtribuicaoMin {
  departamento?: string | null;
  responsavel?: string | null;
}

const TAIL_BYTES = 256 * 1024;
const MINUTO_MS = 60_000;

export class SlaVigia {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private readonly linhaId: string;
  private readonly raizPainel: string;

  constructor(private readonly deps: SlaVigiaDeps) {
    this.linhaId = deps.linhaId ?? 'principal';
    this.raizPainel = deps.triageFile ? dirname(deps.triageFile) : deps.dataDir;
  }

  private atribFile(): string {
    return this.deps.atribuicoesFile ?? join(this.raizPainel, '.equipe', 'atribuicoes.json');
  }
  private deptosFile(): string {
    return this.deps.departamentosFile ?? join(this.raizPainel, '.equipe', 'departamentos.json');
  }
  private dispFile(): string {
    return (
      this.deps.disponibilidadeFile ?? join(this.raizPainel, '.equipe', 'disponibilidade.json')
    );
  }
  private notifFile(): string {
    return this.deps.notificacoesFile ?? join(this.raizPainel, '.equipe', 'notificacoes.jsonl');
  }
  private triageFile(): string {
    return this.deps.triageFile ?? join(this.deps.dataDir, '.triage.json');
  }
  private estadoPath(): string {
    return join(this.deps.dataDir, '.sla-estado.json');
  }

  async start(): Promise<void> {
    await this.agendar();
  }

  private async agendar(): Promise<void> {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      void this.tickNow('auto').catch((err) => logger.error({ err }, 'sla-vigia: tick falhou'));
    }, MINUTO_MS);
    this.timer.unref?.();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async tickNow(motivo: 'auto' | 'manual'): Promise<SlaVigiaResumo> {
    const agora = this.deps.agora?.() ?? Date.now();
    const expediente: ExpedienteConfig = (await lerExpediente(this.deps.dataDir)) ?? {
      ativo: false,
      timezone: 'America/Sao_Paulo',
      dias: {},
      recado_dentro: '',
      recado_fora: '',
    };
    const deptos = await this.lerDepartamentos();
    const atribuicoes = await this.lerMapa<AtribuicaoMin>(this.atribFile());
    const triage = await this.lerMapa<Record<string, unknown>>(this.triageFile());
    const disponibilidade = await this.lerMapa<string>(this.dispFile());
    const estadoAnterior = await this.lerEstado();

    const novoEstado: EstadoSla = {};
    let alertas = 0;

    let dirs: string[] = [];
    try {
      dirs = (await readdir(this.deps.dataDir, { withFileTypes: true }))
        .filter((d) => d.isDirectory() && !d.name.startsWith('.'))
        .map((d) => d.name);
    } catch {
      dirs = [];
    }

    for (const slug of dirs) {
      const chave = chaveDaConversa(slug, this.linhaId);
      const espera = await this.esperaDaConversa(slug);
      if (!espera) continue;
      if (this.bloqueadoPelaTriagem(triage, chave, slug, espera.waitingSinceMs, agora)) continue;
      // F6: sem fallback por slug puro — na Oficina ele casaria a atribuição da principal.
      const atrib = atribuicoes[chave];
      const dept = atrib?.departamento
        ? deptos.find((d) => d.id === atrib.departamento)
        : undefined;
      const meta = dept?.metaPrimeiraRespostaMin;
      if (!dept || meta === undefined || !(meta > 0)) continue;

      const minutos = minutosUteisEntre(espera.waitingSinceMs, agora, expediente);
      const pct = (minutos / meta) * 100;
      if (pct < 80) continue;

      const chaveEstado = `${chave}|${new Date(espera.waitingSinceMs).toISOString()}`;
      const atual: EstadoAlerta = { ...(estadoAnterior[chaveEstado] ?? {}) };

      if (pct >= 80 && !atual.a80Em) {
        const para = this.destinatario(atrib, dept, disponibilidade);
        if (para) {
          await this.notificar(
            para,
            slug,
            espera.nome,
            minutos,
            meta,
            dept.nome,
            pct >= 100 ? 'estourada' : 'alerta80',
          );
          atual.a80Em = new Date(agora).toISOString();
          alertas++;
        }
      }
      if (pct >= 100 && !atual.a100Em) {
        const para = this.destinatario(atrib, dept, disponibilidade);
        if (para) {
          await this.notificar(para, slug, espera.nome, minutos, meta, dept.nome, 'estourada');
          atual.a100Em = new Date(agora).toISOString();
          alertas++;
        }
      }
      if (atual.a80Em || atual.a100Em) novoEstado[chaveEstado] = atual;
    }

    if (JSON.stringify(novoEstado) !== JSON.stringify(estadoAnterior)) {
      await writeJsonAtomicNode(this.estadoPath(), novoEstado);
    }
    logger.info({ motivo, alertas }, 'sla-vigia: tick');
    await this.agendar();
    return { executadoEm: new Date(agora).toISOString(), alertas };
  }

  /** Adiada, silenciada ou resolvida (sem mensagem nova depois do corte) não alerta. */
  private bloqueadoPelaTriagem(
    triage: Record<string, Record<string, unknown>>,
    chave: string,
    slug: string,
    waitingSinceMs: number,
    agora: number,
  ): boolean {
    const mapa = (nome: string): Record<string, unknown> => {
      const v = triage[nome];
      return v && typeof v === 'object' ? v : {};
    };
    if (mapa('muted')[chave] === true || mapa('muted')[slug] === true) return true;
    const snooze = [mapa('snoozedUntil')[chave], mapa('snoozedUntil')[slug]].find(
      (v): v is string => typeof v === 'string',
    );
    if (snooze && Date.parse(snooze) > agora) return true;
    const resolved = [mapa('resolved')[chave], mapa('resolved')[slug]].find(
      (v): v is string => typeof v === 'string',
    );
    if (resolved && waitingSinceMs <= Date.parse(resolved)) return true;
    return false;
  }

  private destinatario(
    atrib: AtribuicaoMin | undefined,
    dept: DepartamentoMin,
    disponibilidade: Record<string, string>,
  ): string | null {
    const dono =
      this.deps.donoLogin !== undefined
        ? this.deps.donoLogin
        : process.env.PANEL_USER?.trim() || null;
    if (atrib?.responsavel && atrib.responsavel !== '@dono') return atrib.responsavel;
    for (const membro of dept.membros) {
      const login = membro === '@dono' ? dono : membro;
      if (!login) continue;
      if (membro === '@dono') return login;
      // Sem registro vale 'online', o mesmo default da disponibilidade do painel.
      if ((disponibilidade[membro] ?? 'online') === 'online') return login;
    }
    return dono;
  }

  private async notificar(
    para: string,
    slug: string,
    nomeConversa: string,
    minutos: number,
    meta: number,
    nomeDepto: string,
    nivel: 'alerta80' | 'estourada',
  ): Promise<void> {
    const file = this.notifFile();
    await mkdir(dirname(file), { recursive: true });
    const minutosTxt = Math.round(minutos);
    const texto =
      nivel === 'estourada'
        ? `SLA estourado: ${nomeConversa} esperando resposta há ${minutosTxt} min de expediente (meta de ${nomeDepto}: ${meta} min).`
        : `SLA em 80%: ${nomeConversa} esperando resposta há ${minutosTxt} min de expediente (meta de ${nomeDepto}: ${meta} min).`;
    const item = {
      id: `ni-${randomUUID()}`,
      para,
      tipo: 'sla',
      slug,
      de: 'sistema',
      deNome: 'SLA',
      texto,
      timestamp: new Date().toISOString(),
      lida: false,
    };
    await appendFile(file, `${JSON.stringify(item)}\n`, 'utf8');
  }

  /**
   * Espera aberta do chat: a primeira mensagem RECEBIDA depois da última
   * mensagem da própria conta no rabo do jsonl. Sem recebida depois da
   * última nossa (ou sem arquivo), null — já respondido/nada a cobrar.
   */
  private async esperaDaConversa(
    slug: string,
  ): Promise<{ waitingSinceMs: number; nome: string } | null> {
    const path = join(this.deps.dataDir, slug, 'messages.jsonl');
    const registros: Array<{ fromMe: boolean; ts: number; nome: string }> = [];
    try {
      const { size } = await stat(path);
      if (size === 0) return null;
      const inicio = Math.max(0, size - TAIL_BYTES);
      const fh = await open(path, 'r');
      let texto: string;
      try {
        const buf = Buffer.alloc(size - inicio);
        await fh.read(buf, 0, buf.length, inicio);
        texto = buf.toString('utf8');
      } finally {
        await fh.close();
      }
      for (const linha of texto.split('\n')) {
        if (!linha.trim()) continue;
        try {
          const m = JSON.parse(linha) as {
            fromMe?: boolean;
            timestamp?: string;
            type?: string;
            group?: string;
            senderName?: string;
          };
          if (m.type === 'call' || !m.timestamp) continue;
          const ts = Date.parse(m.timestamp);
          if (Number.isNaN(ts)) continue;
          const nome = ehNomeLegivel(m.group)
            ? (m.group ?? '')
            : ehNomeLegivel(m.senderName)
              ? (m.senderName ?? '')
              : '';
          registros.push({ fromMe: Boolean(m.fromMe), ts, nome });
        } catch {
          // linha cortada pelo recorte do tail
        }
      }
    } catch {
      return null;
    }
    if (registros.length === 0) return null;
    let ultimaNossa = -1;
    registros.forEach((r, i) => {
      if (r.fromMe) ultimaNossa = i;
    });
    const primeiraRecebida = registros.slice(ultimaNossa + 1).find((r) => !r.fromMe);
    if (!primeiraRecebida) return null;
    let nome = registros.find((r) => r.nome)?.nome ?? '';
    if (!nome) {
      nome = /^dm-\d+$/.test(slug)
        ? formatarFone(this.deps.phoneOf?.(slug.slice(3)) ?? slug.slice(3))
        : slug;
    }
    return { waitingSinceMs: primeiraRecebida.ts, nome };
  }

  private async lerMapa<T>(path: string): Promise<Record<string, T>> {
    try {
      const raw = JSON.parse(await readFile(path, 'utf8')) as unknown;
      return raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw as Record<string, T>)
        : {};
    } catch {
      return {};
    }
  }

  private async lerDepartamentos(): Promise<DepartamentoMin[]> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.deptosFile(), 'utf8'));
      if (!Array.isArray(raw)) return [];
      return raw.filter(
        (d): d is DepartamentoMin =>
          Boolean(d) &&
          typeof d === 'object' &&
          typeof (d as DepartamentoMin).id === 'string' &&
          typeof (d as DepartamentoMin).nome === 'string' &&
          Array.isArray((d as DepartamentoMin).membros),
      );
    } catch {
      return [];
    }
  }

  private async lerEstado(): Promise<EstadoSla> {
    try {
      const raw: unknown = JSON.parse(await readFile(this.estadoPath(), 'utf8'));
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as EstadoSla) : {};
    } catch {
      return {};
    }
  }
}
