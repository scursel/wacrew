import { describe, expect, it } from 'vitest';
import { buscarPorPlaca, veiculoPrincipal, variaveisDeResposta, veiculosEfetivos, type Veiculo } from './veiculos';

const V = (over: Partial<Veiculo> = {}): Veiculo => ({
  id: 'v1',
  placaNormalizada: 'ABC1D23',
  modelo: 'Civic',
  atualizadoEm: '2026-01-01T00:00:00.000Z',
  ...over,
});

describe('veiculosEfetivos', () => {
  it('usa a lista estruturada quando ela existe', () => {
    const lista = [V()];
    expect(veiculosEfetivos({ veiculos: lista, camposCustom: { veiculo: 'Gol 2020' } })).toEqual(lista);
  });

  it('migra o texto legado de forma preguiçosa, extraindo a placa', () => {
    const r = veiculosEfetivos({ camposCustom: { veiculo: 'Civic 2021 · ABC-1234' }, atualizadoEm: '2026-02-01T00:00:00.000Z' });
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ modelo: 'Civic 2021 · ABC-1234', legadoTexto: 'Civic 2021 · ABC-1234', placaNormalizada: 'ABC1234' });
  });

  it('legado sem placa não inventa placa', () => {
    const r = veiculosEfetivos({ camposCustom: { veiculo: 'Gol branco' } });
    expect(r[0]?.placaNormalizada).toBe('');
    expect(r[0]?.modelo).toBe('Gol branco');
  });

  it('sem lista e sem legado, lista vazia (não quebra quem não tem campo novo)', () => {
    expect(veiculosEfetivos({})).toEqual([]);
    expect(veiculosEfetivos({ camposCustom: {} })).toEqual([]);
    expect(veiculosEfetivos(null)).toEqual([]);
  });
});

describe('veiculoPrincipal', () => {
  it('prefere o marcado; sem marca, o primeiro', () => {
    const lista = [V({ id: 'a' }), V({ id: 'b', principal: true })];
    expect(veiculoPrincipal(lista)?.id).toBe('b');
    expect(veiculoPrincipal([V({ id: 'a' }), V({ id: 'b' })])?.id).toBe('a');
    expect(veiculoPrincipal([])).toBeNull();
  });
});

describe('buscarPorPlaca', () => {
  const contatos = [
    { id: 'dm-1', nome: 'Carlos', veiculos: [V()] },
    { id: 'dm-2', nome: 'Maria', veiculos: [V({ id: 'v2', placaNormalizada: 'XYZ9876', modelo: 'Gol' })] },
    { id: 'dm-3', nome: 'Sem placa', camposCustom: { veiculo: 'Uno 2019' } },
  ];

  it('casa placa parcial formatada ou não, dos dois lados', () => {
    expect(buscarPorPlaca(contatos, 'ABC1').map((r) => r.id)).toEqual(['dm-1']);
    expect(buscarPorPlaca(contatos, 'abc-1d').map((r) => r.id)).toEqual(['dm-1']);
    expect(buscarPorPlaca(contatos, 'xyz9876').map((r) => r.id)).toEqual(['dm-2']);
    expect(buscarPorPlaca(contatos, 'ZZZ')).toEqual([]);
  });

  it('casa as duas grafias: consulta Mercosul acha a placa antiga e vice-versa', () => {
    const lista = [{ id: 'dm-9', nome: 'Antigo', veiculos: [V({ placaNormalizada: 'ABC1234', modelo: 'Gol' })] }];
    expect(buscarPorPlaca(lista, 'ABC1C34').map((r) => r.id)).toEqual(['dm-9']);
    expect(buscarPorPlaca(lista, 'ABC1C').map((r) => r.id)).toEqual(['dm-9']);
    const listaMercosul = [{ id: 'dm-8', nome: 'Novo', veiculos: [V({ placaNormalizada: 'ABC1C34', modelo: 'Gol' })] }];
    expect(buscarPorPlaca(listaMercosul, 'ABC1234').map((r) => r.id)).toEqual(['dm-8']);
  });

  it('consulta curta demais não busca', () => {
    expect(buscarPorPlaca(contatos, 'AB')).toEqual([]);
    expect(buscarPorPlaca(contatos, '')).toEqual([]);
  });
});

describe('variaveisDeResposta', () => {
  it('monta as variáveis do veículo principal', () => {
    const vars = variaveisDeResposta([
      V({
        medidaPneu: '205/55 R16 91V',
        proximo: { servico: 'revisão', data: '2026-12-12', km: 50000 },
      }),
    ]);
    expect(vars).toEqual({
      veiculo: 'Civic',
      placa: 'ABC1D23',
      medida_pneu: '205/55 R16 91V',
      proxima_revisao: 'revisão em 12/12/2026 aos 50.000 km',
    });
  });

  it('sem veículo, tudo vazio', () => {
    expect(variaveisDeResposta([])).toEqual({ veiculo: '', placa: '', medida_pneu: '', proxima_revisao: '' });
  });
});
