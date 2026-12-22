import { type FSWatcher, watch } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Role } from './contacts';
import { type FiltroEventos, passaFiltro } from './sse-filtro';
import { formatCursor, tailJsonl } from './sse-tail';
import { resolverPresenca, type PresenceView } from './presence';

/**
 * Núcleo do stream SSE de mensagens novas: acompanha o `messages.jsonl` de uma
 * ou mais conversas, emite cada linha nova como evento com `id:` = cursor de
 * retomada (offset por conversa) e a chave `slug` injetada no JSON. Com cursor
 * de entrada (Last-Event-ID), repõe só o buraco — limitado às últimas
 * `maxReplay` linhas por conversa pra não inundar depois de horas fora.
 * Quem chama decide o transporte (a rota /api/events enfileira os quadros).
 */

export interface FonteStream {
  linha: string;
  dataDir: string;
  /** Slugs puros dentro do DATA_DIR da linha. */
  slugs: string[];
  padrao?: boolean;
}

export interface StreamOpts {
  dataDir: string;
  slugs: string[];
  /**
   * Fontes por linha (multi-linha, fatia 7): substitui dataDir+slugs. A
   * chave da conversa é `<linha>--<slug>` fora da padrão; cursor e
   * inventário são por chave e cada evento ganha `linha`. Sem isto, o
   * comportamento é o legado de 1 fonte.
   */
  fontes?: FonteStream[];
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
  /** Descobre fontes/slugs por linha durante o poll (modo multi-linha). */
  descobrirFontes?: () => Promise<FonteStream[]>;
  /** Emite eventos de reaction, receipt, edit, delete e atribuicao a partir do EOF. */
  incluirEventos?: boolean;
  /** Acompanha `.presence.json` e emite `event: presence` quando a presença muda. */
  presencas?: boolean;
}

export interface StreamHandle {
  close(): void;
  /** Espera a inicialização e drena todas as conversas (útil em teste e no replay). */
  drainAll(): Promise<void>;
}

interface Conversa {
  /** Chave completa da conversa (slug puro na linha padrão). */
  slug: string;
  /** Slug puro dentro da linha (para cursor legado e caminhos). */
  puro?: string;
  /** Linha da fonte (preset só no modo multi-linha; legado omite `linha` dos eventos). */
  linha?: string;
  file: string;
  /** Nome do arquivo vigiado dentro do diretório (fs.watch no diretório). */
  arquivo: string;
  tipo: 'mensagem' | 'entrega' | 'reaction' | 'receipt' | 'edit' | 'delete' | 'media' | 'atribuicao' | 'presence';
  /** Offset do primeiro byte ainda não consumido como linha completa. */
  base: number;
  carry: Buffer;
  draining: boolean;
  replayPendente: boolean;
  /** Último conteúdo bruto lido (só para o arquivo de presença). */
  ultimoBruto?: string;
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
  const padraoId = opts.fontes?.find((f) => f.padrao)?.linha ?? "principal";
  const fontesMode = opts.fontes !== undefined;
  const fontesAtivas: FonteStream[] = [...(opts.fontes ?? [{ linha: "principal", dataDir: opts.dataDir, slugs: opts.slugs, padrao: true }])];
  const chaveDeFonte = (fonte: FonteStream, puro: string): string => (fonte.padrao ? puro : `${fonte.linha}--${puro}`);
  const knownSlugs = new Set<string>(fontesAtivas.flatMap((f) => f.slugs.map((s) => chaveDeFonte(f, s))));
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

  const adicionarSlug = (puro: string, fonte: FonteStream, comCursor: boolean): Conversa[] => {
    const slug = chaveDeFonte(fonte, puro);
    const linha = fontesMode ? fonte.linha : undefined;
    const novas: Conversa[] = [
      {
        slug,
        puro,
        linha,
        file: join(fonte.dataDir, puro, 'messages.jsonl'),
        arquivo: 'messages.jsonl',
        tipo: 'mensagem',
        base: 0,
        carry: Buffer.alloc(0),
        draining: false,
        replayPendente: comCursor && (opts.cursor.has(slug) || opts.cursor.has(puro)),
      },
    ];
    if (opts.incluirEventos) {
      const sidecars: Array<[Conversa['tipo'], string]> = [
        ['reaction', 'reactions.jsonl'],
        ['receipt', 'receipts.jsonl'],
        ['edit', 'edits.jsonl'],
        ['delete', 'deletes.jsonl'],
        ['media', 'media.jsonl'],
      ];
      for (const [tipo, arquivo] of sidecars) {
        novas.push({
          slug,
          puro,
          linha,
          file: join(fonte.dataDir, puro, arquivo),
          arquivo,
          tipo,
          base: 0,
          carry: Buffer.alloc(0),
          draining: false,
          replayPendente: false,
        });
      }
    }
    conversas.push(...novas);
    return novas;
  };

  const adicionarEntrega = (fonte: FonteStream): Conversa => {
    const c: Conversa = {
      slug: '',
      linha: fontesMode ? fonte.linha : undefined,
      file: join(fonte.dataDir, ENTREGAS_FILE),
      arquivo: ENTREGAS_FILE,
      tipo: 'entrega',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: false,
    };
    conversas.push(c);
    return c;
  };

  const adicionarPresenca = (fonte: FonteStream): Conversa => {
    const c: Conversa = {
      slug: '',
      linha: fontesMode ? fonte.linha : undefined,
      file: join(fonte.dataDir, '.presence.json'),
      arquivo: '.presence.json',
      tipo: 'presence',
      base: 0,
      carry: Buffer.alloc(0),
      draining: false,
      replayPendente: false,
    };
    conversas.push(c);
    return c;
  };

  const adicionarFonte = (fonte: FonteStream, comCursor: boolean) => {
    for (const puro of fonte.slugs) adicionarSlug(puro, fonte, comCursor);
    if (opts.entregas) adicionarEntrega(fonte);
    if (opts.presencas) adicionarPresenca(fonte);
  };

  /** Remove conversas (mensagem + sidecars) cuja chave saiu do conjunto atual. */
  const removerChave = (chave: string) => {
    knownSlugs.delete(chave);
    for (let i = conversas.length - 1; i >= 0; i--) {
      const c = conversas[i]!;
      if (c.slug !== chave || c.tipo === 'entrega' || c.tipo === 'presence' || c.tipo === 'atribuicao') continue;
      conversas.splice(i, 1);
      const mapa = conversasPorDir.get(dirname(c.file));
      if (mapa?.get(c.arquivo) === c) mapa.delete(c.arquivo);
    }
    for (const [dir, mapa] of [...conversasPorDir.entries()]) {
      if (mapa.size === 0) {
        watchersPorDir.get(dir)?.close();
        watchersPorDir.delete(dir);
        conversasPorDir.delete(dir);
      }
    }
  };

  /** Posiciona conversas recém-descobertas no fim do arquivo (sem replay). */
  const posicionarNoFim = async (novas: Conversa[]) => {
    for (const c of novas) {
      if (c.tipo === 'presence') continue;
      c.base = await tamanho(c);
      c.carry = Buffer.alloc(0);
      c.replayPendente = false;
      if (c.tipo === 'mensagem') offsets.set(c.slug, c.base);
    }
  };

  for (const fonte of fontesAtivas) adicionarFonte(fonte, true);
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
      if (c.tipo === 'presence') {
        let bruto: string;
        try {
          bruto = await readFile(c.file, 'utf8');
        } catch {
          return;
        }
        if (closed || bruto === c.ultimoBruto) return;
        c.ultimoBruto = bruto;
        let data: { presences?: Record<string, Parameters<typeof resolverPresenca>[0]> };
        try {
          data = JSON.parse(bruto) as { presences?: Record<string, Parameters<typeof resolverPresenca>[0]> };
        } catch {
          return;
        }
        const agora = Date.now();
        for (const [puro, entry] of Object.entries(data?.presences ?? {})) {
          const linha = c.linha;
          const chave = !linha || linha === padraoId ? puro : `${linha}--${puro}`;
          if (!knownSlugs.has(chave)) continue;
          const view: PresenceView | null = resolverPresenca(entry, agora);
          if (!view) continue;
          emit(
            `event: presence\ndata: ${JSON.stringify({ groupSlug: chave, slug: chave, ...view })}\n\n`,
          );
        }
        return;
      }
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
          const slugPuro = typeof obj.slug === 'string' ? obj.slug : '';
          const chave = c.linha ? (c.linha === padraoId ? slugPuro : `${c.linha}--${slugPuro}`) : slugPuro;
          if (knownSlugs.has(chave) || knownSlugs.has(slugPuro)) {
            const payload = c.linha ? { ...obj, slug: chave, linha: c.linha } : obj;
            emit(`event: entrega\ndata: ${JSON.stringify(payload)}\n\n`);
          }
          continue;
        }
        if (c.tipo !== 'mensagem') {
          const payload: Record<string, unknown> = { ...obj, ...(c.slug ? { slug: c.slug } : {}) };
          if (c.tipo === 'atribuicao') {
            if (fontesMode && typeof obj.slug === 'string') payload.linha = obj.slug.includes('--') ? obj.slug.slice(0, obj.slug.indexOf('--')) : padraoId;
          } else if (c.linha) {
            payload.linha = c.linha;
          }
          emit(`event: ${c.tipo}\ndata: ${JSON.stringify(payload)}\n\n`);
          continue;
        }
        offsets.set(c.slug, end);
        if (!passaFiltro(obj as { fromMe?: boolean; origem?: string; sender?: string; ator?: string }, opts.filtro, opts.papelDe)) {
          continue;
        }
        emit(`id: ${formatCursor(offsets)}\ndata: ${JSON.stringify({ ...obj, slug: c.slug, ...(c.linha ? { linha: c.linha } : {}) })}\n\n`);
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
          const fonte0 = fontesAtivas[0] ?? { linha: "principal", dataDir: opts.dataDir, slugs: [], padrao: true };
          const desejadas = new Set(encontrados.map((puro) => chaveDeFonte(fonte0, puro)));
          for (const chave of [...knownSlugs]) {
            if (!desejadas.has(chave)) removerChave(chave);
          }
          const novas: Conversa[] = [];
          for (const puro of encontrados) {
            const chave = chaveDeFonte(fonte0, puro);
            knownSlugs.add(chave);
            if (conversas.some((c) => c.slug === chave && c.tipo === 'mensagem')) continue;
            novas.push(...adicionarSlug(puro, fonte0, false));
          }
          if (novas.length) {
            await posicionarNoFim(novas);
            for (const novo of novas) registrarWatch(novo);
          }
        } catch {
          /* falha pontual na descoberta */
        }
      }
      if (opts.descobrirFontes) {
        try {
          const encontradas = await opts.descobrirFontes();
          if (closed) return;
          const desejadas = new Set<string>();
          for (const fonte of encontradas) {
            for (const puro of fonte.slugs) desejadas.add(chaveDeFonte(fonte, puro));
          }
          // Reconciliação: slug que saiu do conjunto atual perde conversa e watch.
          for (const chave of [...knownSlugs]) {
            if (!desejadas.has(chave)) removerChave(chave);
          }
          knownSlugs.clear();
          for (const chave of desejadas) knownSlugs.add(chave);
          const novas: Conversa[] = [];
          for (const fonte of encontradas) {
            const novaFonte = !fontesAtivas.some((f) => f.linha === fonte.linha);
            if (novaFonte) fontesAtivas.push(fonte);
            for (const puro of fonte.slugs) {
              const chave = chaveDeFonte(fonte, puro);
              if (conversas.some((c) => c.slug === chave && c.tipo === 'mensagem')) continue;
              novas.push(...adicionarSlug(puro, fonte, false));
            }
            if (novaFonte) {
              if (opts.entregas) novas.push(adicionarEntrega(fonte));
              if (opts.presencas) novas.push(adicionarPresenca(fonte));
            }
          }
          if (novas.length) {
            await posicionarNoFim(novas);
            for (const novo of novas) registrarWatch(novo);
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
      const cur = c.tipo === 'mensagem' ? (opts.cursor.get(c.slug) ?? (c.puro ? opts.cursor.get(c.puro) : undefined)) : undefined;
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
    emit(`: conectado slugs=${[...knownSlugs].join(',')}\n\n`);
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
