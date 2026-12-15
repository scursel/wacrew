import { join } from 'node:path';
import { cachedByStat } from './file-cache';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';

/**
 * Corte único da ativação de "mensagem nova em pendências" (hora do servidor).
 * Arquivo próprio, isolado de `.triage.json`: tudo que chegou antes dele conta
 * como já visto, então nenhuma pendência antiga vira verde de surpresa no dia 1.
 */
const CAMINHO = join(DATA_DIR, '.triage-baseline.json');

interface ArquivoBaseline {
  baseline: string;
}

const valido = (b: unknown): b is string => typeof b === 'string' && Number.isFinite(Date.parse(b));

/** Lê o baseline (somente leitura, cacheado por mtime/size). Ausente ou inválido → null. */
export async function lerBaseline(): Promise<string | null> {
  const lido = await cachedByStat(CAMINHO, (raw) => JSON.parse(raw) as { baseline?: unknown }).catch(() => null);
  const b = lido?.baseline;
  return valido(b) ? b : null;
}

/** Grava o baseline uma única vez (idempotente) e o devolve. Só chamar no boot e nos layouts de entrada. */
export async function garantirBaseline(agoraIso?: string): Promise<string> {
  const existente = await lerBaseline();
  if (existente) return existente;
  const estado = await alterarJsonAtomico<ArquivoBaseline>(CAMINHO, { baseline: '' }, (s) => {
    if (!valido(s.baseline)) s.baseline = agoraIso ?? new Date().toISOString();
  });
  return estado.baseline;
}
