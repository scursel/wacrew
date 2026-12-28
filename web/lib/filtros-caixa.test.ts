import { describe, expect, it } from 'vitest';
import { VISTAS_FILA } from './caixa';
import { atalhosFila, filtrosAtivos, podeOrdenar, semFiltros, trocarVista, vistasDisponiveis } from './filtros-caixa';

describe('Filtros da Caixa', () => {
  it('abre em Todas, primeiro atalho e sem selo de filtro extra', () => {
    const padrao = semFiltros();
    expect(padrao.vista).toBe('todas');
    expect(padrao.tipo).toBe('dm');
    expect(atalhosFila).toEqual(['todas', 'fila', 'esperando', 'nao_lidas', 'minhas']);
    expect(filtrosAtivos(padrao, padrao, [], [])).toEqual([]);
    expect(filtrosAtivos({ ...padrao, tipo: 'grupo' }, padrao, [], [])).toEqual([
      { rotulo: 'Grupos', remover: { tipo: 'dm' } },
    ]);
  });

  it('a restrição de Todas não vaza para as demais vistas e voltar a Todas restaura as diretas', () => {
    const todas = semFiltros();
    for (const vista of VISTAS_FILA.filter((v) => v !== 'todas')) {
      const outra = trocarVista(todas, vista);
      expect(outra.tipo).toBe('todos');
      expect(trocarVista({ ...outra, tipo: 'grupo' }, 'todas')).toEqual(todas);
    }
    expect(trocarVista({ ...semFiltros('fila'), tipo: 'grupo' }, 'esperando').tipo).toBe('grupo');
  });

  it('oferece cada vista do perfil uma única vez', () => {
    expect(vistasDisponiveis(true).sort()).toEqual([...VISTAS_FILA].sort());
    expect(vistasDisponiveis(false)).toEqual([...atalhosFila, 'departamento']);
  });

  it('oculta a ordenação onde a fila já determina a prioridade', () => {
    expect(VISTAS_FILA.filter((v) => !podeOrdenar(v))).toEqual(['fila', 'esperando', 'ia']);
    expect(filtrosAtivos({ ...semFiltros('esperando'), ordenacao: 'nome' }, semFiltros(), [], [])).toEqual([]);
  });

  it('remove uma condição de cada vez e volta a Todas ao remover a vista', () => {
    const padrao = semFiltros();
    const ativos = filtrosAtivos(
      { ...padrao, vista: 'departamento', departamento: 'a', linha: 'loja', tipo: 'dm', ordenacao: 'nome', etiquetas: ['Pneus', 'Revisão'] },
      padrao,
      [{ id: 'a', nome: 'Oficina' }],
      ['Matriz', 'Loja'].map((rotulo) => ({ id: rotulo.toLowerCase(), rotulo, cor: 'accent', ultimos4: '' })),
    );
    expect(ativos.map((a) => a.rotulo)).toEqual(['Oficina', 'Linha Loja', 'Diretas', 'Nome de A a Z', '#Pneus', '#Revisão']);
    expect(ativos[0]?.remover).toEqual({ vista: 'todas', tipo: 'dm', ordenacao: 'recente' });
    expect(ativos[1]?.remover).toEqual({ linha: 'todas' });
    expect(ativos[4]?.remover).toEqual({ etiquetas: ['Revisão'] });
    const grupos = filtrosAtivos({ ...semFiltros('departamento'), tipo: 'grupo' }, padrao, [], []);
    expect(grupos[0]?.remover).toMatchObject({ vista: 'todas', tipo: 'grupo' });
  });
});
