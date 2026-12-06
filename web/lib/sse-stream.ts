import { type FSWatcher, watch } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Role } from './contacts';
import { type FiltroEventos, passaFiltro } from './sse-filtro';
import { formatCursor, tailJsonl } from './sse-tail';

/**
 * Núcleo do stream SSE de mensagens novas: acompanha o `messages.jsonl` de uma
 * ou mais conversas, emite cada linha nova como evento com `id:` = cursor de
 * retomada (offset por conversa) e a chave `slug` injetada no JSON. Com cursor
 * de entrada (Last-Event-ID), repõe só o buraco — limitado às últimas
 * `maxReplay` linhas por conversa pra não inundar depois de horas fora.
 * Quem chama decide o transporte (a rota /api/events enfileira os quadros).
 */

export interface StreamOpts {
  dataDir: string;
  slugs: string[];
  /** Offsets de retomada por slug (parseCursor do Last-Event-ID). */
  cursor: Map<string, number>;
  filtro: FiltroEventos;
  papelDe: (sender: string) => Role;
  pollMs?: number;
  heartbeatMs?: number;
  maxReplay?: number;
  /**
   * Também acompanha `<dataDir>/.entregas.jsonl` (transições da fila de
   * entregas humanizadas) e emite `event: entrega` para as conversas do
   * stream. Sem `id:` — não entra no cursor de retomada, começa do fim.
   */
  entregas?: boolean;
  /** Descobre novos slugs dinamicamente durante o poll sem exigir reconexão. */
  descobrirSlugs?: () => Promise<string[]>;
  /** Emite eventos de reaction, receipt, edit, delete e atribuicao a partir do EOF. */
  incluirEventos?: boolean;
}

export interface StreamHandle {
  close(): void;
  /** Espera a inicialização e drena todas as conversas (útil em teste e no replay). */
  drainAll(): Promise<void>;
}

interface Conversa {
  slug: string;
  file: string;
  /** Nome do arquivo vigiado dentro do diretório (fs.watch no diretório). */
  arquivo: string;
  tipo: 'mensagem' | 'entrega' | 'reaction' | 'receipt' | 'edit' | 'delete' | 'atribuicao';
  /** Offset do primeiro byte ainda não consumido como linha completa. */
  base: number;
  carry: Buffer;
  draining: boolean;
  replayPendente: boolean;
}

const ENTREGAS_FILE = '.entregas.jsonl';
const ATRIBUICOES_FILE = join('.equipe', 'atribuicoes.jsonl');
const POLL_MS = 5_000; // rede de segurança caso o fs.watch perca evento
const HEARTBEAT_MS = 25_000; // mantém a conexão viva através do proxy
const MAX_REPLAY = 200;
const MAX_CHUNK_BYTES = 2 * 1024 * 1024;

export function abrirStreamEventos(
  opts: StreamOpts,
  emit: (frame: string) => void,
): StreamHandle {
  const maxReplay = opts.maxReplay ?? MAX_REPLAY;
  const knownSlugs = new Set<string>(opts.slugs);
  const conversas: Conversa[] = [];
  const watchersPorDir = new Map<string, FSWatcher>();
  const conversasPorDir = new Map<string, Map<string, Conversa>>();
  let closed = false;

  const tamanho = (c: Conversa) => stat(c.file).then((s) => s.size).catch(() => 0);

  const registrarWatch = (c: Conversa) => {
    const dir = dirname(c.file);
    let mapa = conversasPorDir.get(dir);
    if (!mapa) {
      mapa = new Map();
      conversasPorDir.set(dir, mapa);
    }
    mapa.set(c.arquivo, c);
    if (closed || watchersPorDir.has(dir)) return;
    try {
      // Apenas 1 watcher por diretório: sobrevive ao rewrite-por-rename e cobre todos os sidecars.
      const watcher = watch(dir, (_event, name) => {
        if (closed) return;
        const targets = conversasPorDir.get(dir);
        if (!targets) return;
        if (typeof name === 'string') {
          const alvo = targets.get(name);
          if (alvo) void drain(alvo);
        } else {
          for (const alvo of targets.values()) void drain(alvo);
        }
      });
      watcher.on('error', () => {
        watcher.close();
        if (watchersPorDir.get(dir) === watcher) watchersPorDir.delete(dir);
      });
      watchersPorDir.set(dir, watcher);
    } catch {
      // diretório da conversa ainda não existe; o poll cobre
    }
  };

  const adicionarSlug = (slug: string, comCursor: boolean) => {
    conversas.push({
      slug,
      file: join(opts.dataDir, slug, 'messages.jsonl'),
      arquivo: 'messages.jsonl',
      tipo: 'mensagem',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: comCursor && opts.cursor.has(slug),
    });
    if (opts.incluirEventos) {
      const sidecars: Array<[Conversa['tipo'], string]> = [
        ['reaction', 'reactions.jsonl'],
        ['receipt', 'receipts.jsonl'],
        ['edit', 'edits.jsonl'],
        ['delete', 'deletes.jsonl'],
      ];
      for (const [tipo, arquivo] of sidecars) {
        conversas.push({
          slug,
          file: join(opts.dataDir, slug, arquivo),
          arquivo,
          tipo,
          base: 0,
          carry: Buffer.alloc(0),
          draining: false,
          replayPendente: false,
        });
      }
    }
  };

  for (const slug of opts.slugs) adicionarSlug(slug, true);

  if (opts.entregas) {
    conversas.push({
      slug: '',
      file: join(opts.dataDir, ENTREGAS_FILE),
      arquivo: ENTREGAS_FILE,
      tipo: 'entrega',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: false,
    });
  }
  if (opts.incluirEventos) {
    conversas.push({
      slug: '',
      file: join(opts.dataDir, ATRIBUICOES_FILE),
      arquivo: 'atribuicoes.jsonl',
      tipo: 'atribuicao',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: false,
    });
  }
  const offsets = new Map<string, number>();
  let poll: ReturnType<typeof setInterval> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let drainingTodas = false;

  const drain = async (c: Conversa) => {
    if (c.draining || closed) return;
    c.draining = true;
    try {
      const size = await tamanho(c);
      if (closed) return;
      if (size < c.base) {
        // arquivo trocado/truncado (rewrite atômico): sem replay do antigo
        c.base = size;
        c.carry = Buffer.alloc(0);
        if (c.tipo === 'mensagem') offsets.set(c.slug, size);
        return;
      }
      let pos = c.base + c.carry.length;
      if (size === pos) return;
      if (c.replayPendente && size - pos > MAX_CHUNK_BYTES) {
        // Last-Event-ID muito antigo: limita a alocação aos últimos bytes antes de fatiar maxReplay.
        c.base = size - MAX_CHUNK_BYTES;
        c.carry = Buffer.alloc(0);
        pos = c.base;
      }
      const fh = await open(c.file, 'r');
      let chunk: Buffer;
      try {
        if (closed) return;
        const lerBytes = Math.min(size - pos, MAX_CHUNK_BYTES);
        chunk = Buffer.alloc(lerBytes);
        const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos);
        chunk = chunk.subarray(0, bytesRead);
      } finally {
        await fh.close();
      }
      if (closed) return;
      const r = tailJsonl(c.carry, chunk, c.base);
      c.base += r.consumed;
      c.carry = r.carry;
      let linhas = r.lines;
      if (c.replayPendente) {
        c.replayPendente = false;
        if (linhas.length > maxReplay) {
          emit(`: replay truncado slug=${c.slug} ignoradas=${linhas.length - maxReplay}\n\n`);
          linhas = linhas.slice(-maxReplay);
        }
      }
      for (const { line, end } of linhas) {
        let obj: Record<string, unknown>;
        try {
          obj = JSON.parse(line) as Record<string, unknown>;
        } catch {
          continue; // linha corrompida: inútil pro consumidor, segue a vida
        }
        if (c.tipo === 'entrega') {
          const slug = typeof obj.slug === 'string' ? obj.slug : '';
          if (knownSlugs.has(slug)) emit(`event: entrega\ndata: ${JSON.stringify(obj)}\n\n`);
          continue;
        }
        if (c.tipo !== 'mensagem') {
          emit(`event: ${c.tipo}\ndata: ${JSON.stringify({ ...obj, ...(c.slug ? { slug: c.slug } : {}) })}\n\n`);
          continue;
        }
        offsets.set(c.slug, end);
        if (!passaFiltro(obj as { fromMe?: boolean; origem?: string; sender?: string; ator?: string }, opts.filtro, opts.papelDe)) {
          continue;
        }
        emit(`id: ${formatCursor(offsets)}\ndata: ${JSON.stringify({ ...obj, slug: c.slug })}\n\n`);
      }
      if (!linhas.length && c.tipo === 'mensagem') offsets.set(c.slug, c.base);
    } catch {
      // arquivo pode não existir ainda; o próximo evento/poll tenta de novo
    } finally {
      c.draining = false;
    }
  };

  const drainTodas = async () => {
    if (drainingTodas || closed) return;
    drainingTodas = true;
    try {
      if (opts.descobrirSlugs) {
        try {
          const encontrados = await opts.descobrirSlugs();
          if (closed) return;
          for (const s of encontrados) {
            if (knownSlugs.has(s)) continue;
            knownSlugs.add(s);
            const antes = conversas.length;
            adicionarSlug(s, false);
            for (const novo of conversas.slice(antes)) {
              registrarWatch(novo);
            }
          }
        } catch {
          /* falha pontual na descoberta */
        }
      }
      for (const c of conversas) {
        if (closed) return;
        await drain(c);
      }
    } finally {
      drainingTodas = false;
    }
  };

  const iniciar = async () => {
    for (const c of conversas) {
      const size = await tamanho(c);
      if (closed) return;
      const cur = c.tipo === 'mensagem' ? opts.cursor.get(c.slug) : undefined;
      // Cursor válido retoma de lá; ausente ou além do arquivo começa do fim.
      if (cur !== undefined && cur <= size) {
        c.base = cur;
      } else {
        c.base = size;
        c.replayPendente = false;
      }
      if (c.tipo === 'mensagem') offsets.set(c.slug, c.base);
      registrarWatch(c);
    }
    if (closed) return;
    emit(`: conectado slugs=${opts.slugs.join(',')}\n\n`);
    await drainTodas();
    if (closed) return;
    poll = setInterval(() => void drainTodas(), opts.pollMs ?? POLL_MS);
    heartbeat = setInterval(() => emit(': ping\n\n'), opts.heartbeatMs ?? HEARTBEAT_MS);
  };
  const pronto = iniciar();

  return {
    close() {
      if (closed) return;
      closed = true;
      for (const w of watchersPorDir.values()) w.close();
      watchersPorDir.clear();
      if (poll) clearInterval(poll);
      if (heartbeat) clearInterval(heartbeat);
    },
    async drainAll() {
      await pronto;
      await drainTodas();
    },
  };
}
