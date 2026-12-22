import type { Dirent } from 'node:fs';
import { readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { serializarArquivo } from './atomic.js';

/** TTL padrão para arquivos temporários órfãos (`.tmp`/`.part`). */
export const TTL_TEMPORARIOS_MS = 60 * 60 * 1000;

export interface LimpezaTmpResultado {
  removidos: string[];
  bytes: number;
}

/**
 * Varre `dir` recursivamente e remove arquivos `.tmp`/`.part` com mtime mais
 * antigo que `ttlMs`. Temporários escritos agora (de outro processo vivo) ficam.
 */
export async function limparTemporariosOrfaos(
  dir: string,
  opts: { ttlMs?: number; now?: number } = {},
): Promise<LimpezaTmpResultado> {
  const ttlMs = opts.ttlMs ?? TTL_TEMPORARIOS_MS;
  const now = opts.now ?? Date.now();
  const removidos: string[] = [];
  let bytes = 0;

  async function andar(pasta: string): Promise<void> {
    let entrada: Dirent[];
    try {
      entrada = await readdir(pasta, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entrada) {
      const caminho = join(pasta, e.name);
      if (e.isDirectory()) {
        await andar(caminho);
        continue;
      }
      if (!e.name.endsWith('.tmp') && !e.name.endsWith('.part')) continue;
      try {
        const info = await stat(caminho);
        if (now - info.mtimeMs <= ttlMs) continue;
        await rm(caminho, { force: true });
        removidos.push(caminho);
        bytes += info.size;
      } catch {
        /* sumiu ou sem permissão: segue */
      }
    }
  }

  await andar(dir);
  return { removidos, bytes };
}

export interface RetencaoResultado {
  permitidas: string[];
  descartadas: number;
}

/**
 * Função pura de retenção para arquivos JSONL (messages.jsonl etc.):
 * descarta linhas cujo `timestamp`/`ts` (ms ou ISO) é anterior a `corteMs`.
 * Linhas sem timestamp legível são preservadas (não destruímos dado desconhecido).
 */
export function linhasPermitidas(linhas: string[], corteMs: number): RetencaoResultado {
  const permitidas: string[] = [];
  let descartadas = 0;
  for (const linha of linhas) {
    const t = linha.trim();
    if (!t) continue;
    let ts: number | null = null;
    try {
      const obj: unknown = JSON.parse(t);
      if (obj && typeof obj === 'object') {
        const bruto =
          'ts' in obj && typeof obj.ts === 'number'
            ? obj.ts
            : 'timestamp' in obj
              ? obj.timestamp
              : undefined;
        if (typeof bruto === 'number' && Number.isFinite(bruto)) ts = bruto;
        else if (typeof bruto === 'string') {
          const n = Date.parse(bruto);
          if (Number.isFinite(n)) ts = n;
        }
      }
    } catch {
      ts = null;
    }
    if (ts !== null && ts < corteMs) {
      descartadas++;
      continue;
    }
    permitidas.push(t);
  }
  return { permitidas, descartadas };
}

/**
 * Aplica a retenção a um `.jsonl` de forma atômica (tmp + rename). Só reescreve
 * quando há linhas descartadas. NÃO é chamada automaticamente pelo FileStore:
 * o hook recomendado é rodar no boot (ver `aplicarRetencaoNoDataDir`) com
 * `WAC_RETENCAO_DIAS > 0`. O cache `seenByGroup` do FileStore deve estar vazio
 * (boot) para não incoar com ids removidos.
 *
 * A função lê o arquivo inteiro em memória sob o lock do grupo: o boot é o
 * único momento seguro para rodar (antes de conectar/backfill). Se o arquivo
 * for muito grande, recomenda-se rodar com o coletor parado; o disparo no boot
 * é fire-and-forget e o backfill pode anexar linhas depois — não é uma janela
 * transacional com o gateway.
 */
export async function aplicarRetencaoJsonl(
  path: string,
  corteMs: number,
): Promise<{ descartadas: number }> {
  // Lock por groupDir (o mesmo do FileStore.saveRecord) para não disputar com
  // o append de mensagens novas durante leitura+filtro+rename.
  const groupDir = dirname(path);
  return serializarArquivo(groupDir, async () => {
    let bruto: string;
    try {
      bruto = await readFile(path, 'utf8');
    } catch {
      return { descartadas: 0 };
    }
    const linhas = bruto.split('\n').filter((l) => l.trim());
    const { permitidas, descartadas } = linhasPermitidas(linhas, corteMs);
    if (descartadas === 0) return { descartadas: 0 };
    const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(tmp, permitidas.length ? `${permitidas.join('\n')}\n` : '', 'utf8');
    await rename(tmp, path);
    return { descartadas };
  });
}

const PASTAS_MIDIA = ['image', 'video', 'audio', 'document', 'sticker', 'gif'];

/**
 * Extrai o timestamp de uma linha JSONL em ms, aceitando `timestamp`/`ts`/`em`/
 * `criadoEm`/`inicio` (número ms ou string ISO). Retorna null se ausente/ilegível.
 */
function timestampDaSidecar(linha: string): number | null {
  try {
    const obj: unknown = JSON.parse(linha);
    if (!obj || typeof obj !== 'object') return null;
    const o = obj as Record<string, unknown>;
    for (const campo of ['timestamp', 'ts', 'em', 'criadoEm', 'inicio']) {
      const bruto = o[campo];
      if (typeof bruto === 'number' && Number.isFinite(bruto)) return bruto;
      if (typeof bruto === 'string') {
        const n = Date.parse(bruto);
        if (Number.isFinite(n)) return n;
      }
    }
  } catch {
    /* corrompida ou não-JSON */
  }
  return null;
}

/**
 * Compacta um `media.jsonl`: remove linhas cujo `mediaPath` não aponta mais
 * para um arquivo existente em `<dataDir>` (o caminho é relativo ao DATA_DIR,
 * ex.: `grupo/image/foto.jpg`). Mantém last-wins por `targetId`, como o leitor
 * do painel (`readMediaOverlays`). Reescreve atomicamente sob o lock do grupo.
 * Se o arquivo não existir, no-op. Deve ser chamada sob `serializarArquivo(groupDir)`.
 */
export async function compactarOverlayMidia(groupDir: string): Promise<{ descartadas: number }> {
  const path = join(groupDir, 'media.jsonl');
  const dataDir = dirname(groupDir);
  let bruto: string;
  try {
    bruto = await readFile(path, 'utf8');
  } catch {
    return { descartadas: 0 };
  }
  const ultima = new Map<string, { linha: string; mediaPath: string }>();
  let invalidas = 0;
  for (const linha of bruto.split('\n')) {
    const t = linha.trim();
    if (!t) continue;
    let obj: { targetId?: unknown; mediaPath?: unknown };
    try {
      obj = JSON.parse(t) as { targetId?: unknown; mediaPath?: unknown };
    } catch {
      invalidas++;
      continue;
    }
    if (
      typeof obj.targetId !== 'string' ||
      !obj.targetId ||
      typeof obj.mediaPath !== 'string' ||
      !obj.mediaPath
    ) {
      invalidas++;
      continue;
    }
    const mediaPath = obj.mediaPath;
    const existe = await stat(join(dataDir, mediaPath)).then(
      (i) => i.isFile(),
      () => false,
    );
    if (!existe) continue;
    ultima.delete(obj.targetId);
    ultima.set(obj.targetId, { linha: t, mediaPath });
  }
  const original = bruto.split('\n').filter((l) => l.trim()).length;
  if (ultima.size === original && invalidas === 0) return { descartadas: 0 };
  const linhas = [...ultima.values()].map((v) => v.linha);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, linhas.length ? `${linhas.join('\n')}\n` : '', 'utf8');
  await rename(tmp, path);
  return { descartadas: original - linhas.length };
}

/**
 * Poda linhas antigas de um sidecar JSONL append-only por timestamp (mtime/idade
 * da própria linha via campos comuns: `timestamp`/`ts`/`em`/`criadoEm`/`inicio`,
 * ISO ou ms). Linhas sem timestamp legível são preservadas. Reescreve atomicamente
 * (tmp + rename) sob o lock do grupo; se o arquivo não existir ou nada for
 * descartado, no-op. Deve ser chamada sob `serializarArquivo(groupDir)`.
 */
async function podarSidecarJsonlSemLock(
  path: string,
  corteMs: number,
): Promise<{ descartadas: number }> {
  let bruto: string;
  try {
    bruto = await readFile(path, 'utf8');
  } catch {
    return { descartadas: 0 };
  }
  const permitidas: string[] = [];
  let descartadas = 0;
  for (const linha of bruto.split('\n')) {
    const t = linha.trim();
    if (!t) continue;
    const ts = timestampDaSidecar(t);
    if (ts !== null && ts < corteMs) {
      descartadas++;
      continue;
    }
    permitidas.push(t);
  }
  if (descartadas === 0) return { descartadas: 0 };
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, permitidas.length ? `${permitidas.join('\n')}\n` : '', 'utf8');
  await rename(tmp, path);
  return { descartadas };
}

export async function podarSidecarJsonl(
  path: string,
  corteMs: number,
): Promise<{ descartadas: number }> {
  return serializarArquivo(dirname(path), () => podarSidecarJsonlSemLock(path, corteMs));
}

/**
 * Remove mídia (`<grupo>/<kind>/...`) e transcrições (`<grupo>/transcripts/*.txt`)
 * com mtime anterior a `corteMs`. Não toca sidecars (`*.jsonl`, `*.json`, `avatar.jpg`)
 * exceto o overlay `media.jsonl`, que é compactado após a poda para não apontar
 * para arquivos removidos. Deve ser chamada sob `serializarArquivo(groupDir)`
 * (aplicarRetencaoNoDataDir faz isso).
 */
export async function podarMidiaPorIdade(
  groupDir: string,
  corteMs: number,
): Promise<{ removidos: number }> {
  let removidos = 0;
  const podarDir = async (pasta: string, filtro: (nome: string) => boolean): Promise<void> => {
    let entradas: Dirent[];
    try {
      entradas = await readdir(pasta, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entradas) {
      if (!e.isFile() || !filtro(e.name)) continue;
      const caminho = join(pasta, e.name);
      try {
        const info = await stat(caminho);
        if (info.mtimeMs >= corteMs) continue;
        await rm(caminho, { force: true });
        removidos++;
      } catch {
        /* sumiu: segue */
      }
    }
  };
  const ehSidecar = (nome: string): boolean =>
    nome.endsWith('.json') || nome.endsWith('.jsonl') || nome === 'avatar.jpg';
  for (const kind of PASTAS_MIDIA) {
    await podarDir(join(groupDir, kind), (nome) => !ehSidecar(nome));
  }
  await podarDir(join(groupDir, 'transcripts'), (nome) => nome.endsWith('.txt'));
  await compactarOverlayMidia(groupDir);
  return { removidos };
}

/** Aplica retenção a todos os grupos sob `<dataDir>/<slug>/`. */
export async function aplicarRetencaoNoDataDir(
  dataDir: string,
  corteMs: number,
): Promise<{ arquivos: number; descartadas: number; midiaRemovida: number }> {
  let arquivos = 0;
  let descartadas = 0;
  let midiaRemovida = 0;
  let grupos: Dirent[];
  try {
    grupos = await readdir(dataDir, { withFileTypes: true });
  } catch {
    return { arquivos, descartadas, midiaRemovida };
  }
  for (const g of grupos) {
    if (!g.isDirectory()) continue;
    const groupDir = join(dataDir, g.name);
    const r = await aplicarRetencaoJsonl(join(groupDir, 'messages.jsonl'), corteMs);
    if (r.descartadas > 0) {
      arquivos++;
      descartadas += r.descartadas;
    }
    const m = await serializarArquivo(groupDir, async () => {
      const removidos = await podarMidiaPorIdade(groupDir, corteMs);
      // Sidecars append-only aplicam-se a mensagens ainda existentes; a retenção
      // apaga mensagens antigas também, então podar com a mesma janela é coerente.
      // `log.md` é markdown cronológico: não é podado (cresce linear, mantido para histórico).
      // ATENÇÃO (Mac): `podarMidiaPorIdade` → `compactarOverlayMidia` descarta
      // overlays cujo `mediaPath` não existe localmente. Num Mac sincronizado da
      // nuvem (mídia baixada sob demanda), o arquivo pode ainda não estar no
      // disco e o overlay seria perdido. Não ligue `WAC_RETENCAO_DIAS` no Mac.
      for (const sidecar of [
        'reactions.jsonl',
        'receipts.jsonl',
        'polls.jsonl',
        'poll-votes.jsonl',
        'calls.jsonl',
        'edits.jsonl',
        'deletes.jsonl',
      ]) {
        await podarSidecarJsonlSemLock(join(groupDir, sidecar), corteMs);
      }
      return removidos;
    });
    midiaRemovida += m.removidos;
  }
  return { arquivos, descartadas, midiaRemovida };
}

export interface DiscoStatus {
  pct: number;
  alerta: boolean;
  livreBytes: number;
  totalBytes: number;
}

type StatfsLike = (path: string) => Promise<{ bavail: number; blocks: number; bsize: number }>;

/** Mede uso do disco que contém `dir`; injetável em teste via `statfsFn`. */
export async function verificarDisco(
  dir: string,
  opts: { limitePct?: number; statfsFn?: StatfsLike } = {},
): Promise<DiscoStatus> {
  const limitePct = opts.limitePct ?? 90;
  const fs = await (opts.statfsFn ?? statfs)(dir);
  const totalBytes = fs.blocks * fs.bsize;
  const livreBytes = fs.bavail * fs.bsize;
  const pct = totalBytes > 0 ? ((totalBytes - livreBytes) / totalBytes) * 100 : 0;
  return { pct, alerta: pct >= limitePct, livreBytes, totalBytes };
}

/** Loga alerta se o disco passar do limite. */
export async function alertarDiscoSeCheio(
  dir: string,
  log: { warn: (obj: object, msg: string) => void },
  opts: { limitePct?: number; statfsFn?: StatfsLike } = {},
): Promise<DiscoStatus | null> {
  try {
    const status = await verificarDisco(dir, opts);
    if (status.alerta) {
      log.warn(
        {
          dir,
          pct: Number(status.pct.toFixed(1)),
          livreMB: Math.round(status.livreBytes / 1048576),
        },
        'Disco do DATA_DIR acima do limite de alerta',
      );
    }
    return status;
  } catch {
    return null;
  }
}
