import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeJsonAtomic } from './json-store';
import { estadoInicial, type KanbanState } from './kanban';
import { normalizarChave } from './linhas';
import { DATA_DIR, registroDeLinhas } from './paths';

/** Persistência do board (server-only — o módulo kanban.ts é puro/client-safe). */

const FILE = () => join(DATA_DIR, '.kanban.json');

/**
 * Cartões referenciam a CHAVE da conversa (multi-linha, fatia 2): padrão no
 * slug legado byte a byte; demais em `<linha>--<slug>`. Normaliza na borda
 * (leitura e escrita) — o módulo puro kanban.ts só move chaves opacas.
 */
function normalizarCartoes(cartoes: Record<string, string>): Record<string, string> {
  const registro = registroDeLinhas();
  return Object.fromEntries(Object.entries(cartoes).map(([slug, coluna]) => [normalizarChave(slug, registro), coluna]));
}

export async function readKanban(): Promise<KanbanState> {
  try {
    const parsed = JSON.parse(await readFile(FILE(), 'utf8')) as Partial<KanbanState>;
if (Array.isArray(parsed.colunas) && parsed.colunas.length > 0) {
      return {
        colunas: parsed.colunas,
        cartoes: normalizarCartoes(parsed.cartoes ?? {}),
        ...(parsed.modelo === 'oficina' ? { modelo: 'oficina' as const } : {}),
      };
    }
  } catch {
    // arquivo ausente/corrompido → estado inicial
  }
  return estadoInicial();
}

export async function writeKanban(state: KanbanState): Promise<void> {
  await writeJsonAtomic(FILE(), { ...state, cartoes: normalizarCartoes(state.cartoes) });
}
