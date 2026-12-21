import { describe, expect, it } from 'vitest';
import { estadoLivre, estadoOficina, type KanbanState } from './kanban';

function livre(): KanbanState {
  return {
    colunas: [
      { id: 'c1', nome: 'Entrada' },
      { id: 'c2', nome: 'VIP', recolhida: true },
    ],
    cartoes: { 'grupo-a': 'c2', 'grupo-oficina': 'pronto' },
  };
}

describe('estadoOficina preserva o quadro livre', () => {
  it('voltar ao modelo livre restaura colunas, recolhidas e posições', () => {
    const antes = livre();
    const oficina = estadoOficina(antes);
    expect(oficina.modelo).toBe('oficina');
    expect(oficina.cartoes).toEqual({ 'grupo-oficina': 'pronto' });

    const volta = estadoLivre(oficina);
    expect(volta.modelo).toBe('livre');
    expect(volta.colunas).toEqual(antes.colunas);
    expect(volta.cartoes).toEqual(antes.cartoes);
  });

  it('reaplicar estadoOficina não perde o quadro livre guardado', () => {
    const antes = livre();
    const volta = estadoLivre(estadoOficina(estadoOficina(antes)));
    expect(volta.colunas).toEqual(antes.colunas);
    expect(volta.cartoes).toEqual(antes.cartoes);
  });
});
