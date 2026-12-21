import type { Dirent } from 'node:fs';
import { readdir, readFile, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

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
 */
export async function aplicarRetencaoJsonl(
  path: string,
  corteMs: number,
): Promise<{ descartadas: number }> {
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
}

/** Aplica retenção a todos os `messages.jsonl` sob `<dataDir>/<slug>/`. */
export async function aplicarRetencaoNoDataDir(
  dataDir: string,
  corteMs: number,
): Promise<{ arquivos: number; descartadas: number }> {
  let arquivos = 0;
  let descartadas = 0;
  let grupos: Dirent[];
  try {
    grupos = await readdir(dataDir, { withFileTypes: true });
  } catch {
    return { arquivos, descartadas };
  }
  for (const g of grupos) {
    if (!g.isDirectory()) continue;
    const r = await aplicarRetencaoJsonl(join(dataDir, g.name, 'messages.jsonl'), corteMs);
    if (r.descartadas > 0) {
      arquivos++;
      descartadas += r.descartadas;
    }
  }
  return { arquivos, descartadas };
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
