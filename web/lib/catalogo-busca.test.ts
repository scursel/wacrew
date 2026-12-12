import { describe, expect, it } from 'vitest';
import {
  analisarMedida,
  buscarCatalogo,
  exportarCsvCatalogo,
  extrairMedida,
  itensRelevantesPara,
  planejarImportacaoCsv,
  textoPrecoItem,
  validarEntradaItemCatalogo,
  type ItemCatalogo,
} from './catalogo-busca';

const base: ItemCatalogo = {
  id: '1',
  servico: 'Pneu',
  categoria: 'pneu',
  medida: '205/55 R16 91V',
  marca: 'Michelin',
  tipoPreco: 'fechado',
  precoCentavos: 54900,
  prazoTipico: 'mesmo dia',
  garantia: '12 meses',
  incluso: 'montagem e balanceamento',
  ativo: true,
  atualizadoEm: '2026-06-01T00:00:00.000Z',
};

describe('medida', () => {
  it('aceita os três formatos e casa entre si', () => {
    for (const f of ['205/55 R16', '205/55r16', '2055516', '205/55 R16 91V']) {
      expect(analisarMedida(f)?.chave).toBe('2055516');
    }
    expect(analisarMedida('205/55 R16 91V')?.exibicao).toBe('205/55 R16 91V');
    expect(analisarMedida('205/5 R16')).toBeNull();
    expect(extrairMedida('quanto custa o pneu 205/55 R16?')).toMatchObject({ chave: '2055516' });
    expect(extrairMedida('liguei ontem, sem medida')).toBeNull();
  });
});

describe('busca e texto pronto', () => {
  it('busca por medida nos formatos e por marca/serviço', () => {
    const itens = [base, { ...base, id: '2', servico: 'Alinhamento 3D', categoria: 'alinhamento', medida: undefined, marca: undefined, tipoPreco: 'a_partir_de' as const, precoCentavos: 12000 }];
    expect(buscarCatalogo(itens, '205/55r16')[0]?.id).toBe('1');
    expect(buscarCatalogo(itens, '2055516')[0]?.id).toBe('1');
    expect(buscarCatalogo(itens, 'michelin')[0]?.id).toBe('1');
    expect(buscarCatalogo(itens, 'alinhamento')[0]?.id).toBe('2');
    expect(buscarCatalogo(itens, '')).toHaveLength(2);
  });

  it('texto pronto traz preço da tabela; sem preço vira consultar', () => {
    const fechado = textoPrecoItem(base);
    expect(fechado).toContain('549,00');
    expect(fechado).toContain('montagem e balanceamento');
    expect(fechado).toContain('Prazo típico: mesmo dia');
    expect(fechado).toContain('Garantia: 12 meses');

    const consulta = textoPrecoItem({ ...base, tipoPreco: 'consultar', precoCentavos: undefined });
    expect(consulta).toContain('preço sob consulta');
    expect(consulta).not.toContain('549');

    const aPartir = textoPrecoItem({ ...base, tipoPreco: 'a_partir_de' });
    expect(aPartir).toContain('a partir de');
  });

  it('relevância para contexto acha a medida citada e ignora texto comum', () => {
    expect(itensRelevantesPara(['quanto tá o 205/55 R16?'], [base]).map((i) => i.id)).toEqual(['1']);
    expect(itensRelevantesPara(['bom dia, tudo bem?'], [base])).toEqual([]);
  });
});

describe('validação e CSV', () => {
  it('fechado sem preço recusa; consultar sem preço passa', () => {
    expect(validarEntradaItemCatalogo({ servico: 'Freio', tipoPreco: 'fechado' })).toMatchObject({ erro: expect.stringContaining('preço') });
    expect(validarEntradaItemCatalogo({ servico: 'Freio', tipoPreco: 'consultar' })).not.toHaveProperty('erro');
    expect(validarEntradaItemCatalogo({ servico: '', tipoPreco: 'fechado', precoCentavos: 100 })).toHaveProperty('erro');
  });

  it('exportar e importar faz round-trip e nomeia linha inválida', () => {
    const csv = exportarCsvCatalogo([base]);
    const plano = planejarImportacaoCsv(csv, [], '2026-06-02T00:00:00.000Z', () => 'novo-1');
    expect(plano.erros).toEqual([]);
    expect(plano.criados).toBe(1);
    expect(plano.itens[0]).toMatchObject({ servico: 'Pneu', tipoPreco: 'fechado', precoCentavos: 54900, medida: '205/55 R16 91V' });

    const deNovo = planejarImportacaoCsv(csv.replace('549.00', '599.00'), plano.itens, '2026-06-03T00:00:00.000Z');
    expect(deNovo.atualizados).toBe(1);
    expect(deNovo.itens[0]!.precoCentavos).toBe(59900);
    expect(deNovo.itens[0]!.atualizadoEm).toBe('2026-06-03T00:00:00.000Z');

    const comErro = planejarImportacaoCsv('servico,categoria,tipo_preco,preco\nFreio,freios,fechado,\nÓleo,oleo-revisao,consultar,\n', [], '2026-06-02T00:00:00.000Z');
    expect(comErro.erros).toHaveLength(1);
    expect(comErro.erros[0]).toContain('linha 2');
    expect(comErro.criados).toBe(1);
  });
});
