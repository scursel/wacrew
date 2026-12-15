import { readFile, stat } from 'node:fs/promises';

/**
 * Cache em memória de arquivo parseado, invalidado por (mtime, size).
 *
 * Feito pro padrão do coletor: arquivos append-only que mudam raramente em
 * relação à frequência de leitura do painel. O caminho quente vira um stat()
 * por arquivo; o parse (leitura + JSON por linha) só roda quando o arquivo
 * realmente mudou. Leituras concorrentes do mesmo arquivo dividem o parse em
 * voo. Processo único por container — sem invalidação distribuída.
 *
 * O cache é limitado (LRU por ordem de uso): acima do teto, o menos usado
 * sai — memória não cresce sem bound com a base.
 */

interface Entry {
  mtimeMs: number;
  size: number;
  value: unknown;
}

const MAX_ENTRADAS = 8192;

const cache = new Map<string, Entry>();
const emVoo = new Map<string, Promise<unknown>>();

function guardar(path: string, entry: Entry): void {
  cache.delete(path);
  cache.set(path, entry);
  while (cache.size > MAX_ENTRADAS) {
    const maisAntigo = cache.keys().next().value;
    if (maisAntigo === undefined) break;
    cache.delete(maisAntigo);
  }
}

/**
 * Devolve o parse do arquivo, reusando o cache enquanto (mtime, size) não
 * mudam. Arquivo ausente → null (e não envenena o cache: se surgir depois,
 * é lido normalmente). Chamadas simultâneas para o mesmo arquivo e a mesma
 * versão compartilham uma única leitura+parse.
 */
export async function cachedByStat<T>(
  path: string,
  parse: (raw: string) => T,
): Promise<T | null> {
  let s: Awaited<ReturnType<typeof stat>>;
  try {
    s = await stat(path);
  } catch {
    cache.delete(path);
    return null;
  }

  const hit = cache.get(path);
  if (hit && hit.mtimeMs === s.mtimeMs && hit.size === s.size) {
    // LRU: o uso move a entrada para o fim.
    cache.delete(path);
    cache.set(path, hit);
    return hit.value as T;
  }

  const chaveVoo = `${path}\0${s.mtimeMs}\0${s.size}`;
  const voo = emVoo.get(chaveVoo);
  if (voo) return voo as Promise<T>;

  const promessa = (async () => {
    const value = parse(await readFile(path, 'utf8'));
    guardar(path, { mtimeMs: s.mtimeMs, size: s.size, value });
    return value;
  })();
  emVoo.set(chaveVoo, promessa);
  try {
    return (await promessa) as T;
  } finally {
    if (emVoo.get(chaveVoo) === promessa) emVoo.delete(chaveVoo);
  }
}
