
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
  /** Modelo do quadro: livre (colunas do operador) ou oficina (etapas da OS). */
  modelo?: 'livre' | 'oficina';
  /** Quadro livre preservado enquanto o modelo oficina está ativo. */
  livre?: { colunas: KanbanColuna[]; cartoes: Record<string, string> };
}

/** Etapas da OS-lite (Feature 5): ids estáveis das colunas do modelo oficina. */
export const ETAPAS_OFICINA = [
  'recebido',
  'avaliando',
  'aguardando-aprovacao',
  'aguardando-peca',
  'em-servico',
  'pronto',
] as const;

export type EtapaOficina = (typeof ETAPAS_OFICINA)[number];

/** Rótulos das etapas da OS-lite (client-safe: a Caixa usa no chip da linha). */
export const ROTULO_ETAPA_OFICINA: Record<EtapaOficina, string> = {
  recebido: 'Recebido',
  avaliando: 'Avaliando',
  'aguardando-aprovacao': 'Aguardando aprovação',
  'aguardando-peca': 'Aguardando peça',
  'em-servico': 'Em serviço',
  pronto: 'Pronto',
};

/**
 * Estado do modelo oficina: 6 colunas com ids iguais às etapas da OS.
 * Cartões existentes sem coluna oficina voltam para a primeira (recebido).
 */
export function estadoOficina(atual: KanbanState): KanbanState {
  // Guarda o quadro livre uma única vez para que voltar ao modelo livre
  // restaure colunas e posições dos cartões.
  const livre =
    atual.livre ??
    (atual.modelo === 'oficina'
      ? undefined
      : { colunas: atual.colunas, cartoes: atual.cartoes });
  return {
    modelo: 'oficina',
    colunas: ETAPAS_OFICINA.map((id) => ({
      id,
      nome: ROTULO_ETAPA_OFICINA[id],
      ...(atual.colunas.find((c) => c.id === id)?.recolhida !== undefined
        ? { recolhida: atual.colunas.find((c) => c.id === id)!.recolhida }
        : {}),
    })),
    cartoes: Object.fromEntries(
      Object.entries(atual.cartoes).filter(([, col]) =>
        (ETAPAS_OFICINA as readonly string[]).includes(col),
      ),
    ),
    ...(livre ? { livre } : {}),
  };
}

/** Volta ao modelo livre restaurando as colunas/posições preservadas. */
export function estadoLivre(atual: KanbanState): KanbanState {
  if (!atual.livre) return { ...atual, modelo: 'livre' };
  const { livre, ...resto } = atual;
  return { ...resto, modelo: 'livre', colunas: livre.colunas, cartoes: livre.cartoes };
}

/** Coluna do quadro oficina para uma etapa da OS (só faz sentido no modelo oficina). */
export function colunaDaEtapa(etapa: EtapaOficina): string {
  return etapa;
}

/** Etapa da OS de uma coluna do modelo oficina; null fora do modelo/coluna. */
export function etapaDaColuna(state: KanbanState, colunaId: string): EtapaOficina | null {
  if (state.modelo !== 'oficina') return null;
  return (ETAPAS_OFICINA as readonly string[]).includes(colunaId)
    ? (colunaId as EtapaOficina)
    : null;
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
