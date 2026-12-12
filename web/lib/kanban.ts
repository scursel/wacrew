
/**
 * Kanban do /clientes: colunas 100% do operador, cartão = chat.
 * Atribuição por exceção: cartão sem entrada em `cartoes` pertence à
 * PRIMEIRA coluna — chat novo entra no board sem escrita nenhuma.
 */

export interface KanbanColuna {
  id: string;
  nome: string;
  /** Coluna recolhida na UI (ex.: "Oculto"). */
  recolhida?: boolean;
}

export interface KanbanState {
  colunas: KanbanColuna[];
  /** slug -> id da coluna. Ausente = primeira coluna. */
  cartoes: Record<string, string>;
}

export function estadoInicial(): KanbanState {
  return { colunas: [{ id: novoId(), nome: 'Entrada' }], cartoes: {} };
}

function novoId(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function colunaDoCartao(state: KanbanState, slug: string): string {
  const atribuida = state.cartoes[slug];
  const primeira = state.colunas[0]?.id ?? '';
  if (!atribuida) return primeira;
  return state.colunas.some((c) => c.id === atribuida) ? atribuida : primeira;
}

export function moverCartao(state: KanbanState, slug: string, colunaId: string): KanbanState {
  const cartoes = { ...state.cartoes };
  // Primeira coluna é o default — sem entrada, o arquivo não acumula lixo.
  if (colunaId === state.colunas[0]?.id) delete cartoes[slug];
  else cartoes[slug] = colunaId;
  return { ...state, cartoes };
}

export function criarColuna(state: KanbanState, nome: string): KanbanState {
  const limpo = nome.trim();
  if (!limpo) return state;
  return { ...state, colunas: [...state.colunas, { id: novoId(), nome: limpo }] };
}

export function renomearColuna(state: KanbanState, id: string, nome: string): KanbanState {
  const limpo = nome.trim();
  if (!limpo) return state;
  return {
    ...state,
    colunas: state.colunas.map((c) => (c.id === id ? { ...c, nome: limpo } : c)),
  };
}

export function recolherColuna(state: KanbanState, id: string, recolhida: boolean): KanbanState {
  return {
    ...state,
    colunas: state.colunas.map((c) => (c.id === id ? { ...c, recolhida } : c)),
  };
}

export function excluirColuna(state: KanbanState, id: string): KanbanState {
  if (state.colunas.length <= 1) return state; // sempre sobra uma coluna
  const colunas = state.colunas.filter((c) => c.id !== id);
  // Cartões da coluna excluída voltam pro default (primeira restante).
  const cartoes = Object.fromEntries(
    Object.entries(state.cartoes).filter(([, col]) => col !== id),
  );
  return { colunas, cartoes };
}

/**
 * Salva um estado otimista. Se o salvamento falhar (null), devolve o estado
 * anterior para o cartão voltar à coluna de origem. `anterior` pode ser um
 * getter: com saves sobrepostos, quem confirma no meio avança o confirmado —
 * e o rollback de um save que falha depois deve voltar para esse confirmado
 * mais novo, não para o snapshot de quando ele começou.
 */
export async function salvarComRollback(
  anterior: KanbanState | (() => KanbanState),
  salvar: () => Promise<KanbanState | null>,
): Promise<{ state: KanbanState; ok: boolean }> {
  const real = await salvar();
  if (real) return { state: real, ok: true };
  return { state: typeof anterior === 'function' ? anterior() : anterior, ok: false };
}
