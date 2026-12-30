import { describe, expect, it } from 'vitest';
import {
  type FiltrosClientes,
  type LinhaCliente,
  atividadeDiaria,
  contagemDosSegmentos,
  contarParados,
  ehTrabalho,
  filtrarLinhas,
  ordenarLinhas,
  rotuloUltimaMsg,
  totaisDaTabela,
} from './clientes-tabela';

// 12/10/2026 15:00 em Brasília.
const AGORA = Date.parse('2026-10-12T18:00:00Z');

function linha(over: Partial<LinhaCliente> = {}): LinhaCliente {
  return {
    slug: 'x',
    nome: 'X',
    tipo: 'grupo',
    etiquetas: [],
    aguardando: false,
    waitingMs: 0,
    silenciado: false,
    ultimaTimestamp: null,
    msgsCliente30d: 0,
    ...over,
  };
}

describe('atividadeDiaria', () => {
  it('conta por dia de Brasília, do mais antigo para hoje', () => {
    const dias = atividadeDiaria(
      [
        { timestamp: '2026-10-12T13:00:00Z' }, // hoje 10:00
        { timestamp: '2026-10-12T17:59:00Z' }, // hoje 14:59
        { timestamp: '2026-10-12T02:59:00Z' }, // 11/10 23:59 em Brasília
        { timestamp: '2026-09-13T12:00:00Z' }, // 29 dias atrás
      ],
      AGORA,
    );
    expect(dias).toHaveLength(30);
    expect(dias[29]).toBe(2);
    expect(dias[28]).toBe(1);
    expect(dias[0]).toBe(1);
    expect(dias.reduce((a, b) => a + b, 0)).toBe(4);
  });

  it('ignora o que é mais velho que a janela, futuro ou inválido', () => {
    const dias = atividadeDiaria(
      [
        { timestamp: '2026-09-12T12:00:00Z' }, // 30 dias atrás: fora
        { timestamp: '2026-10-12T19:00:00Z' }, // depois de agora
        { timestamp: 'lixo' },
      ],
      AGORA,
    );
    expect(dias.every((n) => n === 0)).toBe(true);
  });

  it('aceita outro tamanho de janela', () => {
    expect(atividadeDiaria([{ timestamp: '2026-10-12T13:00:00Z' }], AGORA, 7)).toEqual([0, 0, 0, 0, 0, 0, 1]);
  });
});

describe('rotuloUltimaMsg', () => {
  it('hoje mostra a hora de Brasília', () => {
    expect(rotuloUltimaMsg('2026-10-12T13:05:00Z', AGORA)).toBe('10:05');
  });
  it('ontem, dia da semana até 6 dias, depois dia e mês', () => {
    expect(rotuloUltimaMsg('2026-10-11T23:00:00Z', AGORA)).toBe('ontem'); // 11/10 20:00
    expect(rotuloUltimaMsg('2026-10-12T02:00:00Z', AGORA)).toBe('ontem'); // 11/10 23:00 em Brasília
    expect(rotuloUltimaMsg('2026-10-08T15:00:00Z', AGORA)).toBe('qui');
    expect(rotuloUltimaMsg('2026-10-06T15:00:00Z', AGORA)).toBe('ter');
    expect(rotuloUltimaMsg('2026-10-05T15:00:00Z', AGORA)).toBe('5 out');
    expect(rotuloUltimaMsg('2026-09-29T15:00:00Z', AGORA)).toBe('29 set');
  });
  it('outro ano leva o ano', () => {
    expect(rotuloUltimaMsg('2025-08-12T15:00:00Z', AGORA)).toBe('12 ago 2025');
  });
  it('sem data ou inválida vira travessão; relógio adiantado conta como hoje', () => {
    expect(rotuloUltimaMsg(null, AGORA)).toBe('—');
    expect(rotuloUltimaMsg('lixo', AGORA)).toBe('—');
    expect(rotuloUltimaMsg('2026-10-12T18:30:00Z', AGORA)).toBe('15:30');
  });
});

describe('ehTrabalho', () => {
  it('grupo é trabalho, menos o marcado só como pessoal', () => {
    expect(ehTrabalho(linha({ tipo: 'grupo' }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'grupo', etiquetas: ['Pessoal'] }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'grupo', etiquetas: ['Pessoal', 'Acme'] }))).toBe(true);
  });
  it('conversa direta só com etiqueta de empresa ou orçamento enviado', () => {
    expect(ehTrabalho(linha({ tipo: 'dm' }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Pessoal'] }))).toBe(false);
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Acme'] }))).toBe(true);
    expect(ehTrabalho(linha({ tipo: 'dm', orcamentos: 1 }))).toBe(true);
  });
  it('orçamento vale mais que a etiqueta pessoal', () => {
    expect(ehTrabalho(linha({ tipo: 'dm', etiquetas: ['Pessoal'], orcamentos: 2 }))).toBe(true);
  });
});

describe('filtrarLinhas', () => {
  const linhas = [
    linha({ slug: 'g1', nome: 'Clínica Ébano', tipo: 'grupo', etiquetas: ['Bug'], aguardando: true }),
    linha({ slug: 'g2', nome: 'Norte Logística', tipo: 'grupo' }),
    linha({ slug: 'dm-1', nome: 'Lia', tipo: 'dm', etiquetas: ['Lead'] }),
    linha({ slug: 'dm-2', nome: 'Mãe', tipo: 'dm', etiquetas: ['Pessoal'] }),
    linha({ slug: 'g3', nome: 'Alfa', tipo: 'grupo' }),
  ];
  const base: FiltrosClientes = { contexto: 'trabalho', busca: '', segmento: 'todos', etiqueta: null };
  const slugs = (f: Partial<FiltrosClientes>) => filtrarLinhas(linhas, { ...base, ...f }).map((l) => l.slug);

  it('contexto de trabalho tira o pessoal; tudo mostra todos', () => {
    expect(slugs({})).toEqual(['g1', 'g2', 'dm-1', 'g3']);
    expect(slugs({ contexto: 'tudo' })).toEqual(['g1', 'g2', 'dm-1', 'dm-2', 'g3']);
  });
  it('busca sem acento e sem caixa', () => {
    expect(slugs({ busca: 'clinica' })).toEqual(['g1']);
    expect(slugs({ busca: '  LOGÍS ' })).toEqual(['g2']);
  });
  it('segmentos esperando, grupos e conversas diretas; etiqueta', () => {
    expect(slugs({ segmento: 'esperando' })).toEqual(['g1']);
    expect(slugs({ segmento: 'grupos' })).toEqual(['g1', 'g2', 'g3']);
    expect(slugs({ segmento: 'dms' })).toEqual(['dm-1']);
    expect(slugs({ etiqueta: 'Lead' })).toEqual(['dm-1']);
  });
  it('silenciado esperando não entra em Esperando, como no rodapé e no cabeçalho', () => {
    const comMudo = [...linhas, linha({ slug: 'g4', nome: 'Mudo', aguardando: true, silenciado: true })];
    expect(filtrarLinhas(comMudo, { ...base, segmento: 'esperando' }).map((l) => l.slug)).toEqual(['g1']);
    expect(contagemDosSegmentos(comMudo, base).esperando).toBe(1);
  });
  it('contagem de cada segmento com os outros filtros valendo', () => {
    expect(contagemDosSegmentos(linhas, base)).toEqual({ todos: 4, esperando: 1, grupos: 3, dms: 1 });
    expect(contagemDosSegmentos(linhas, { ...base, contexto: 'tudo', segmento: 'grupos' })).toEqual({
      todos: 5,
      esperando: 1,
      grupos: 3,
      dms: 2,
    });
  });
});

describe('contarParados', () => {
  it('conta pela última mensagem, não pelo início da espera, e ignora silenciado', () => {
    const base = { aguardando: true, waitingMs: 20 * 86_400_000 };
    expect(
      contarParados(
        [
          linha({ ...base, ultimaEsperaEm: '2026-10-12T12:00:00Z' }), // voltou a escrever hoje
          linha({ ...base, ultimaEsperaEm: '2026-10-01T12:00:00Z' }),
          linha({ ...base, ultimaEsperaEm: '2026-10-01T12:00:00Z', silenciado: true }),
          linha({ ...base, aguardando: false }),
        ],
        AGORA,
      ),
    ).toBe(1);
  });
});

describe('ordenarLinhas', () => {
  const linhas = [
    linha({ slug: 'a', nome: 'Beta', msgsCliente30d: 40, ultimaTimestamp: '2026-10-10T10:00:00Z' }),
    linha({ slug: 'b', nome: 'alfa', msgsCliente30d: 90, ultimaTimestamp: '2026-10-12T10:00:00Z' }),
    linha({ slug: 'c', nome: 'Ômega', msgsCliente30d: 300, ultimaTimestamp: null }),
    linha({ slug: 'd', nome: 'Delta', msgsCliente30d: 10, ultimaTimestamp: '2026-10-11T10:00:00Z' }),
  ];
  const ordem = (chave: Parameters<typeof ordenarLinhas>[1]['chave'], desc = true) =>
    ordenarLinhas(linhas, { chave, desc }).map((l) => l.slug);

  it('espera mantém a ordem que veio do servidor', () => {
    expect(ordem('espera')).toEqual(['a', 'b', 'c', 'd']);
  });
  it('atividade e última mensagem', () => {
    expect(ordem('atividade')).toEqual(['c', 'b', 'a', 'd']);
    expect(ordem('ultima')).toEqual(['b', 'd', 'a', 'c']);
    expect(ordem('ultima', false)).toEqual(['a', 'd', 'b', 'c']);
  });
  it('nome em ordem alfabética do português', () => {
    expect(ordem('nome', false)).toEqual(['b', 'a', 'd', 'c']);
  });
  it('orçamentos: quem recebeu mais primeiro', () => {
    const comOrc = [
      linha({ slug: 'x', orcamentos: 1 }),
      linha({ slug: 'y' }),
      linha({ slug: 'z', orcamentos: 3 }),
    ];
    expect(ordenarLinhas(comOrc, { chave: 'orcamento', desc: true }).map((l) => l.slug)).toEqual(['z', 'x', 'y']);
  });
});

describe('totaisDaTabela', () => {
  it('conta clientes e quem espera (sem silenciados)', () => {
    const t = totaisDaTabela([
      linha({ aguardando: true }),
      linha({ aguardando: true, silenciado: true }),
      linha({}),
    ]);
    expect(t).toEqual({ clientes: 3, esperando: 1 });
  });
});
