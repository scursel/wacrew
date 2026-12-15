import { describe, expect, it } from 'vitest';
import type { Evento } from './google/evento';
import {
  agendaDoDia,
  compromissosRestantes,
  dataPorExtenso,
  estadoDoWhatsApp,
  fraseDoDia,
  interrompidasHoje,
  ordenarTickets,
  resumoDaFila,
  resumoEsperando,
  resumoEsperandoPorLinha,
  sinaisDoDia,
  textoDaFila,
} from './hoje';

const MIN = 60_000;
const H = 60 * MIN;
const ms = (iso: string) => Date.parse(iso);
/** Segunda, 12 de outubro de 2026, 15:00 em Brasília. */
const AGORA = ms('2026-10-12T18:00:00Z');

describe('dataPorExtenso', () => {
  it('dia da semana, dia e mês em Brasília', () => {
    // 23:00 de quarta em Brasília, já quinta em UTC
    expect(dataPorExtenso(ms('2026-10-08T02:00:00Z'))).toBe('Quarta, 7 de outubro');
    expect(dataPorExtenso(ms('2026-10-11T15:00:00Z'))).toBe('Domingo, 11 de outubro');
    expect(dataPorExtenso(ms('2026-03-01T12:00:00Z'))).toBe('Domingo, 1 de março');
  });
});

describe('fraseDoDia', () => {
  it('junta as três partes com vírgula e "e", no plural ou no singular', () => {
    expect(fraseDoDia({ esperando: 7, comIa: 2, compromissos: 2 })).toBe(
      '7 clientes esperando resposta, a IA cuidando de 2 conversas e 2 compromissos até o fim do dia.',
    );
    expect(fraseDoDia({ esperando: 1, comIa: 1, compromissos: 1 })).toBe(
      '1 cliente esperando resposta, a IA cuidando de 1 conversa e 1 compromisso até o fim do dia.',
    );
  });
  it('zero vira frase de dia calmo', () => {
    expect(fraseDoDia({ esperando: 0, comIa: 0, compromissos: 0 })).toBe(
      'Ninguém esperando resposta, a IA sem envios na fila e nenhum compromisso até o fim do dia.',
    );
  });
  it('o que ainda não se sabe (agenda ou fila fora do ar) fica de fora', () => {
    expect(fraseDoDia({ esperando: 3, comIa: null, compromissos: null })).toBe('3 clientes esperando resposta.');
    expect(fraseDoDia({ esperando: 3, comIa: 2, compromissos: null })).toBe(
      '3 clientes esperando resposta e a IA cuidando de 2 conversas.',
    );
    expect(fraseDoDia({ esperando: 0, comIa: null, compromissos: 4 })).toBe(
      'Ninguém esperando resposta e 4 compromissos até o fim do dia.',
    );
  });
});

describe('resumoEsperando', () => {
  it('conta o total e quem passou de 4 h (a mesma régua do anel)', () => {
    expect(resumoEsperando([{ waitingMs: 4 * H }, { waitingMs: 4 * H + 1 }, { waitingMs: 10 * MIN }])).toEqual({
      total: 3,
      acimaDe4h: 1,
      paradas: 0,
    });
  });
  it('multi-linha: separa esperando e >4h por linha (sem linha = padrão)', () => {
    const r = resumoEsperandoPorLinha(
      [
        { waitingMs: 5 * H },
        { waitingMs: 10 * MIN, linha: 'oficina' },
        { waitingMs: 6 * H, linha: 'oficina' },
      ],
      [
        { id: 'principal', rotulo: 'Principal' },
        { id: 'oficina', rotulo: 'Oficina' },
      ],
    );
    expect(r).toEqual([
      { linha: 'principal', rotulo: 'Principal', total: 1, acimaDe4h: 1 },
      { linha: 'oficina', rotulo: 'Oficina', total: 2, acimaDe4h: 1 },
    ]);
  });
  it('espera de mais de 7 dias fica de fora do total e conta à parte, como na Caixa', () => {
    expect(resumoEsperando([{ waitingMs: 2 * H }, { waitingMs: 7 * 24 * H + 1 }, { waitingMs: 30 * 24 * H }])).toEqual({
      total: 1,
      acimaDe4h: 0,
      paradas: 2,
    });
  });
  it('espera >7d com última msg recente (ultimaMsgMs <= 7d) conta como ativa e não como parada', () => {
    expect(
      resumoEsperando([
        { waitingMs: 10 * 24 * H, ultimaMsgMs: 5 * MIN },
        { waitingMs: 10 * 24 * H, ultimaMsgMs: 8 * 24 * H },
      ]),
    ).toEqual({ total: 1, acimaDe4h: 1, paradas: 1 });
  });
});

describe('estadoDoWhatsApp', () => {
  it('aberto, pareando (QR ou conectando) ou desconectado', () => {
    expect(estadoDoWhatsApp({ connection: 'open' })).toBe('conectado');
    expect(estadoDoWhatsApp({ connection: 'close', qr: 'abc' })).toBe('pareando');
    expect(estadoDoWhatsApp({ connection: 'connecting' })).toBe('pareando');
    expect(estadoDoWhatsApp({ connection: 'qr' })).toBe('pareando');
    expect(estadoDoWhatsApp({ connection: 'close' })).toBe('desconectado');
    expect(estadoDoWhatsApp(null)).toBe('desconectado');
  });
});

describe('sinaisDoDia', () => {
  const esperando = [
    { slug: 'norte', groupName: 'Norte Logística', waitingMs: 26 * H },
    { slug: 'bonito', groupName: 'Café Bonito', waitingMs: 3 * 24 * H + 5 * H },
    { slug: 'trigal', groupName: 'Padaria Trigal', waitingMs: 5 * H },
  ];
  const s = sinaisDoDia(esperando, AGORA);

  it('só quem espera há mais de 24 h vira sinal', () => {
    expect(s.map((x) => [x.slug, x.texto, x.tom])).toEqual([
      ['norte', 'sem resposta há 26 h', 'perigo'],
      ['bonito', 'sem resposta há 3 dias', 'perigo'],
    ]);
  });
  it('cada item tem chave única', () => {
    expect(new Set(s.map((x) => x.chave)).size).toBe(s.length);
  });
  it('cada item explica o que fazer', () => {
    expect(s.find((x) => x.slug === 'norte')?.explicacao).toBe(
      'cliente esperando resposta há mais de 24 h: responder ou marcar como resolvido na caixa',
    );
  });
  it('inclui remetente e prévia da mensagem no sinal de espera quando disponível', () => {
    const comPrevia = sinaisDoDia(
      [
        { slug: 'acme', groupName: 'Acme Corp', waitingMs: 30 * H, who: 'Marina', preview: 'Consegue revisar o relatório?' },
        { slug: 'dm-1', groupName: 'Carlos', waitingMs: 28 * H, who: 'Carlos', preview: 'Bom dia, tudo certo?' },
      ],
      AGORA,
    );
    expect(comPrevia.find((x) => x.slug === 'acme')?.explicacao).toBe('Marina: Consegue revisar o relatório?');
    expect(comPrevia.find((x) => x.slug === 'dm-1')?.explicacao).toBe('Bom dia, tudo certo?');
  });
  it('nota baixa recente do CSAT vira sinal com link; vencida ou ignorada, não', () => {
    const res = sinaisDoDia([], AGORA, {
      csatBaixas: [
        { slug: 'dm-1', nome: 'Carlos', nota: 2, timestamp: '2026-10-11T18:00:00Z' },
        { slug: 'dm-2', nome: 'Antiga', nota: 1, timestamp: '2026-09-01T18:00:00Z' },
        { slug: 'dm-3', nome: 'Ignorada', nota: 1, timestamp: '2026-10-12T10:00:00Z' },
      ],
      sinaisIgnorados: { 'dm-3|csat-baixa': '2026-10-12T11:00:00Z' },
    });
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ slug: 'dm-1', nome: 'Carlos', tom: 'perigo' });
    expect(res[0]!.texto).toContain('nota baixa');
    expect(res[0]!.texto).toContain('2/5');
  });
  it('corta esperas paradas acima de 7 dias (ESPERA_PARADA_MS)', () => {
    const res = sinaisDoDia(
      [
        { slug: 'no-limite', groupName: 'Banco X', waitingMs: 7 * 24 * H },
        { slug: 'parada', groupName: 'Portaria', waitingMs: 7 * 24 * H + 1 },
      ],
      AGORA,
    );
    expect(res.map((x) => x.slug)).toEqual(['no-limite']);
  });
  it('filtra sinais ignorados e conversas silenciadas (muted)', () => {
    const filtrados = sinaisDoDia(esperando, AGORA, {
      sinaisIgnorados: {
        'norte|espera': '2026-10-12T10:00:00Z',
      },
      muted: {
        bonito: true,
      },
    });
    const chaves = filtrados.map((x) => x.chave);
    expect(chaves).not.toContain('norte|espera');
    expect(filtrados.some((x) => x.slug === 'bonito')).toBe(false);
    expect(filtrados).toEqual([]);
  });
  it('mantém o piso de 24 h pela espera, mesmo com mensagem recente', () => {
    const s = sinaisDoDia(
      [{ slug: 'recente', groupName: 'Recente', waitingMs: 10 * H, ultimaMsgMs: 10 * MIN }],
      AGORA,
    );
    expect(s).toEqual([]);
  });
  it('inclui espera de 10d reativada por mensagem recente (ultimaMsgMs <= 7d)', () => {
    const s = sinaisDoDia(
      [{ slug: 'reativado', groupName: 'Reativado', waitingMs: 10 * 24 * H, ultimaMsgMs: 10 * MIN }],
      AGORA,
    );
    expect(s.map((x) => x.slug)).toEqual(['reativado']);
  });
});

describe('fila da IA', () => {
  const t = (ticket: string, estado: string, entregarEm: string, iniciadoEm: string | null = null) => ({
    ticket,
    slug: ticket,
    estado,
    enviados: 0,
    total: 2,
    entregarEm,
    iniciadoEm,
  });
  const tickets = [
    t('b', 'agendado', '2026-10-12T18:40:00Z'),
    t('a', 'entregando', '2026-10-12T17:59:00Z', '2026-10-12T17:59:30Z'),
    t('c', 'agendado', '2026-10-12T18:20:00Z'),
    t('fim', 'entregue', '2026-10-12T17:00:00Z'),
  ];
  it('conta só o que está vivo e acha a próxima entrega', () => {
    expect(resumoDaFila(tickets)).toEqual({ total: 3, entregando: 1, agendados: 2, proximaMs: ms('2026-10-12T18:20:00Z') });
  });
  it('entregando primeiro, depois agendado pelo horário', () => {
    expect(ordenarTickets(tickets).map((x) => x.ticket)).toEqual(['a', 'c', 'b']);
  });
  it('texto da célula "Com a IA"', () => {
    expect(textoDaFila(resumoDaFila(tickets))).toBe('1 entregando agora');
    expect(textoDaFila(resumoDaFila([tickets[0] as (typeof tickets)[number]]))).toBe('próxima às 15:40');
    expect(textoDaFila(resumoDaFila([]))).toBe('nada na fila');
    expect(textoDaFila(null)).toBe('fila indisponível');
  });
});

describe('interrompidasHoje', () => {
  it('tickets distintos interrompidos hoje (Brasília) no registro de entregas', () => {
    const linhas = [
      { ts: '2026-10-12T12:00:00Z', ticket: 'a', estado: 'agendado' },
      { ts: '2026-10-12T12:01:00Z', ticket: 'a', estado: 'interrompido' },
      { ts: '2026-10-12T12:01:00Z', ticket: 'a', estado: 'interrompido' },
      { ts: '2026-10-12T14:00:00Z', ticket: 'b', estado: 'interrompido' },
      { ts: '2026-10-12T02:00:00Z', ticket: 'c', estado: 'interrompido' }, // dia 11 em Brasília
      { ts: '2026-10-12T15:00:00Z', ticket: 'd', estado: 'entregue' },
    ];
    expect(interrompidasHoje(linhas, AGORA)).toBe(2);
  });
});

describe('agenda do dia', () => {
  const ev = (id: string, inicio: string, fim: string, extra: Partial<Evento> = {}): Evento => ({
    id,
    agenda: 'principal',
    titulo: id,
    inicio,
    fim,
    diaInteiro: false,
    convidados: [],
    recorrente: false,
    editavel: true,
    cor: '#2459d6',
    ...extra,
  });
  const eventos = [
    ev('radar', '2026-10-12T09:00:00-03:00', '2026-10-12T09:15:00-03:00', { local: 'lembrete do radar' }),
    ev('call', '2026-10-12T11:00:00-03:00', '2026-10-12T12:00:00-03:00', { meet: 'https://meet.google.com/x' }),
    ev('agora', '2026-10-12T14:30:00-03:00', '2026-10-12T15:30:00-03:00', { convidados: ['a@x', 'b@x'] }),
    ev('entrega', '2026-10-12T15:43:00-03:00', '2026-10-12T16:30:00-03:00'),
    ev('revisar', '2026-10-12T18:30:00-03:00', '2026-10-12T19:00:00-03:00'),
    ev('prazo', '2026-10-12', '2026-10-13', { diaInteiro: true }),
    ev('ontem', '2026-10-11T09:00:00-03:00', '2026-10-11T10:00:00-03:00'),
  ];

  it('faixa das 8 às 20 h com os blocos do dia e a linha do agora', () => {
    const a = agendaDoDia(eventos, AGORA, 10);
    expect([a.inicioH, a.fimH, a.marcas]).toEqual([8, 20, [8, 11, 14, 17, 20]]);
    expect(a.agora).toBeCloseTo((7 / 12) * 100);
    const radar = a.blocos.find((b) => b.chave === 'principal|radar');
    expect(radar?.esquerda).toBeCloseTo((1 / 12) * 100);
    expect(radar?.largura).toBeCloseTo((15 / 720) * 100);
    expect(radar?.passado).toBe(true);
    expect(a.blocos.some((b) => b.chave.endsWith('ontem') || b.chave.endsWith('prazo'))).toBe(false);
  });
  it('lista: dia todo primeiro, depois por horário, com estado e detalhe', () => {
    const a = agendaDoDia(eventos, AGORA, 10);
    expect(a.itens.map((i) => [i.titulo, i.quando, i.estado, i.detalhe])).toEqual([
      ['prazo', 'dia todo', 'normal', 'só você'],
      ['radar', '09:00', 'passado', 'lembrete do radar'],
      ['call', '11:00', 'passado', 'Google Meet'],
      ['agora', '14:30', 'agora', 'agora, até 15:30'],
      ['entrega', '15:43', 'proximo', 'daqui a 43 min'],
      ['revisar', '18:30', 'normal', 'só você'],
    ]);
    expect(a.restantes).toBe(0);
  });
  it('sem espaço, os já passados saem primeiro', () => {
    const a = agendaDoDia(eventos, AGORA, 4);
    expect(a.itens.map((i) => i.titulo)).toEqual(['prazo', 'agora', 'entrega', 'revisar']);
    expect(a.restantes).toBe(2);
  });
  it('evento curto ganha largura mínima na faixa', () => {
    const a = agendaDoDia([ev('rapido', '2026-10-12T10:00:00-03:00', '2026-10-12T10:05:00-03:00')], AGORA);
    expect(a.blocos[0]?.largura).toBeCloseTo(1.6);
  });
  it('evento cedo ou tarde estica a faixa, que fecha em múltiplo de 4 h para as marcas caírem em horas cheias', () => {
    const tarde = agendaDoDia([ev('tarde', '2026-10-12T21:00:00-03:00', '2026-10-12T22:10:00-03:00')], AGORA);
    expect([tarde.inicioH, tarde.fimH, tarde.marcas]).toEqual([8, 24, [8, 12, 16, 20, 24]]);
    const ambos = agendaDoDia(
      [ev('cedo', '2026-10-12T06:30:00-03:00', '2026-10-12T07:00:00-03:00'), ev('tarde', '2026-10-12T21:00:00-03:00', '2026-10-12T22:10:00-03:00')],
      AGORA,
    );
    expect([ambos.inicioH, ambos.fimH, ambos.marcas]).toEqual([4, 24, [4, 9, 14, 19, 24]]);
  });
  it('próximo distante mostra horas e minutos', () => {
    const a = agendaDoDia([ev('longe', '2026-10-12T17:20:00-03:00', '2026-10-12T18:00:00-03:00')], AGORA);
    expect(a.itens[0]?.detalhe).toBe('daqui a 2 h 20 min');
  });
  it('compromissos até o fim do dia: com horário e ainda não terminados', () => {
    expect(compromissosRestantes(eventos, AGORA)).toBe(3);
  });
});
