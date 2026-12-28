import { describe, expect, it } from 'vitest';
import { VISTAS_FILA } from './caixa';
import { atalhosFila, filtrosAtivos, podeOrdenar, semFiltros, vistasDisponiveis } from './filtros-caixa';

describe('Filtros da Caixa', () => {
  it('mantém os quatro atalhos e oferece só as vistas do perfil', () => {
    expect(atalhosFila).toEqual(['fila', 'esperando', 'nao_lidas', 'minhas']);
    expect(vistasDisponiveis(true).sort()).toEqual([...VISTAS_FILA].sort());
    expect(vistasDisponiveis(false)).toEqual(['todas', ...atalhosFila, 'departamento']);
  });

  it('oculta a ordenação onde a fila já determina a prioridade', () => {
    expect(VISTAS_FILA.filter((v) => !podeOrdenar(v))).toEqual(['fila', 'esperando', 'ia']);
    expect(filtrosAtivos({ ...semFiltros(), ordenacao: 'nome' }, semFiltros(), [], [])).toEqual([]);
  });

  it('remove uma condição de cada vez e volta ao último atalho', () => {
    const padrao = semFiltros('minhas');
    const ativos = filtrosAtivos(
      { ...padrao, vista: 'departamento', departamento: 'a', linha: 'loja', tipo: 'dm', ordenacao: 'nome', etiquetas: ['Pneus', 'Revisão'] },
      padrao,
      [{ id: 'a', nome: 'Oficina' }],
      ['Matriz', 'Loja'].map((rotulo) => ({ id: rotulo.toLowerCase(), rotulo, cor: 'accent', ultimos4: '' })),
    );
    expect(ativos.map((a) => a.rotulo)).toEqual(['Oficina', 'Linha Loja', 'Diretas', 'Nome de A a Z', '#Pneus', '#Revisão']);
    expect(ativos[0]?.remover).toEqual({ vista: 'minhas', ordenacao: 'recente' });
    expect(ativos[1]?.remover).toEqual({ linha: 'todas' });
    expect(ativos[4]?.remover).toEqual({ etiquetas: ['Revisão'] });
  });
});
