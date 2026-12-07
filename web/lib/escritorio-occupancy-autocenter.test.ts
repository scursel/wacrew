import { describe, expect, it } from 'vitest';
import { TileType } from '@/app/(painel)/escritorio/office/types';
import {
  ATTENDANT_VENDAS_ID,
  escolherAtendente,
  chaveSaida,
  criarMemoriaOcupacao,
  planejarOcupacaoAutocenter,
  syncAutocenterOccupancy,
  tilesEsperaZona,
  timeoutSaidaMs,
  type ClienteOcupacaoAutocenter,
  type EscritorioOcupavel,
  type MemoriaOcupacao,
  type PersonagemOcupacao,
} from './escritorio-occupancy-autocenter';

const SEATS = [
  'seat-rec-2',
  'seat-rec-1',
  'seat-vnd-balc-01',
  'seat-vnd-1',
  'seat-fin-balc-01',
  'seat-fin-1',
  'seat-out-1',
];

function cliente(p: Partial<ClienteOcupacaoAutocenter> & { slug: string }): ClienteOcupacaoAutocenter {
  return {
    zonaAutocenter: 'recepcao',
    statusConversa: 'aberta',
    ...p,
    canonico: p.canonico ?? p.slug,
  };
}

function baseEntrada(over: Partial<Parameters<typeof planejarOcupacaoAutocenter>[0]> = {}) {
  const memoria = over.memoria ?? criarMemoriaOcupacao();
  return {
    now: 1_000,
    clientes: [] as ClienteOcupacaoAutocenter[],
    seatUids: SEATS,
    postVendas: 'post-vnd',
    postFinanceiro: 'post-fin',
    postRec: 'post-rec',
    temPorta: true,
    tileEsperaAtual: new Map<string, { col: number; row: number }>(),
    noMapa: new Set<string>(),
    assentoAtual: new Map<string, string | null>(),
    naPorta: new Set<string>(),
    tilesEspera: {
      recepcao: [],
      vendas: [],
      financeiro: [],
      outros: [],
    },
    ...over,
    memoria,
  };
}

describe('escolherAtendente', () => {
  it('escolhe o login lexicográfico e cai em genérico se vazio', () => {
    expect(escolherAtendente(['bia', 'ana', 'ana', '  '])).toBe('ana');
    expect(escolherAtendente([null, undefined, ''])).toBeNull();
  });
});

describe('planejarOcupacaoAutocenter', () => {
  it('no load não spawna quem já está resolvida', () => {
    const memoria = criarMemoriaOcupacao();
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        clientes: [
          cliente({ slug: 'ja', statusConversa: 'resolvida', resolvedCut: 'c1', zonaAutocenter: 'vendas' }),
          cliente({ slug: 'fila', zonaAutocenter: 'recepcao' }),
        ],
      }),
    );
    expect(plano.ignorarResolvida).toEqual(['ja']);
    expect(plano.spawn.map((s) => s.canonico)).toEqual(['fila']);
    expect(plano.iniciarSaida).toEqual([]);
    expect(memoria.saidas.get(chaveSaida('ja', 'c1'))?.fase).toBe('concluida');
    expect(plano.hostessPostUid).toBe('post-rec');
    expect(plano.spawn[0]?.seatUid).toBe('seat-rec-1');
  });

  it('overflow de vendas sem atividade ganha tile de espera na recepção (não null)', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        clientes: [
          cliente({ slug: 'a', zonaAutocenter: 'vendas' }),
          cliente({ slug: 'b', zonaAutocenter: 'vendas' }),
          cliente({ slug: 'c', zonaAutocenter: 'vendas' }),
        ],
        tilesEspera: {
          recepcao: [{ col: 17, row: 18 }],
          vendas: [],
          financeiro: [],
          outros: [],
        },
      }),
    );
    const porCanon = Object.fromEntries(plano.spawn.map((s) => [s.canonico, s]));
    expect(porCanon.a?.seatUid).toBe('seat-rec-1');
    expect(porCanon.b?.seatUid).toBe('seat-rec-2');
    expect(porCanon.c?.seatUid).toBeNull();
    expect(porCanon.c?.tileEspera).toEqual({ col: 17, row: 18 });
    expect(porCanon.c?.zona).toBe('recepcao');
  });

  it('overflow não sobrepõe cliente novo no tile já ocupado por quem está esperando', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        // Só o assento do balcão: sem assento livre na recepção, quem está
        // em atendimento e não cabe no balcão espera na recepção.
        seatUids: ['seat-vnd-balc-01'],
        clientes: [
          cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1000 }),
          cliente({ slug: 'b', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1000 }),
          cliente({ slug: 'c', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1000 }),
        ],
        noMapa: new Set(['a', 'b']),
        assentoAtual: new Map([
          ['a', 'seat-vnd-balc-01'],
          ['b', null],
        ]),
        tileEsperaAtual: new Map([['b', { col: 21, row: 4 }]]),
        tilesEspera: {
          recepcao: [
            { col: 21, row: 4 },
            { col: 28, row: 7 },
          ],
          vendas: [],
          financeiro: [],
          outros: [],
        },
      }),
    );
    const b = plano.manter.find((m) => m.canonico === 'b');
    const c = plano.spawn.find((s) => s.canonico === 'c');
    expect(b?.tileEspera).toEqual({ col: 21, row: 4 });
    expect(c?.tileEspera).toEqual({ col: 28, row: 7 });
  });

  it('tilesEsperaZona espalha os primeiros pontos pela sala em vez de empilhar na borda', () => {
    const tileMap: TileType[][] = Array.from({ length: 12 }, () =>
      Array.from({ length: 22 }, () => TileType.FLOOR_3),
    );
    const tiles = tilesEsperaZona('recepcao', tileMap, new Set(), new Set());
    expect(tiles.length).toBeGreaterThan(20);
    const primeiros = tiles.slice(0, 6);
    for (let i = 0; i < primeiros.length; i++) {
      for (let j = i + 1; j < primeiros.length; j++) {
        const dist =
          Math.abs(primeiros[i]!.col - primeiros[j]!.col) +
          Math.abs(primeiros[i]!.row - primeiros[j]!.row);
        expect(dist).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it('reserva a recepção da hostess e manda vendas em atendimento pro balcão', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        clientes: [
          cliente({ slug: 'v', zonaAutocenter: 'vendas', responsavel: 'bia', ultimaAtividadeMs: 1000 }),
          cliente({ slug: 'r', zonaAutocenter: 'recepcao' }),
        ],
      }),
    );
    const por = Object.fromEntries([...plano.spawn].map((s) => [s.canonico, s.seatUid]));
    expect(por.r).toBe('seat-rec-1');
    expect(por.v).toBe('seat-vnd-balc-01');
    expect(plano.atendentes.find((a) => a.zona === 'vendas')).toMatchObject({
      login: 'bia',
      postUid: 'post-vnd',
    });
  });

  it('zona sem responsável pede atendente genérico', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        clientes: [cliente({ slug: 'f', zonaAutocenter: 'financeiro' })],
      }),
    );
    expect(plano.atendentes.find((a) => a.zona === 'financeiro')?.login).toBeNull();
  });

  it('agenda uma saída por (canonico, corte) e não repete', () => {
    const memoria = criarMemoriaOcupacao();
    memoria.carregada = true;
    const noMapa = new Set(['ana']);
    const primeira = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        now: 5_000,
        noMapa,
        clientes: [cliente({ slug: 'ana', statusConversa: 'resolvida', resolvedCut: 'cut-a', zonaAutocenter: 'vendas' })],
      }),
    );
    expect(primeira.iniciarSaida).toEqual([{ canonico: 'ana', resolvedCut: 'cut-a', since: 5_000 }]);
    const segunda = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        now: 6_000,
        noMapa,
        clientes: [cliente({ slug: 'ana', statusConversa: 'resolvida', resolvedCut: 'cut-a', zonaAutocenter: 'vendas' })],
      }),
    );
    expect(segunda.iniciarSaida).toEqual([]);
    expect(segunda.saindo).toEqual(['ana']);
    expect([...memoria.saidas.keys()]).toEqual([chaveSaida('ana', 'cut-a')]);
  });

  it('remove ao chegar na porta e no timeout', () => {
    const memoria = criarMemoriaOcupacao();
    memoria.carregada = true;
    memoria.saidas.set(chaveSaida('ana', 'cut-a'), {
      canonico: 'ana',
      resolvedCut: 'cut-a',
      since: 0,
      fase: 'andando',
    });
    const naPorta = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        now: 4_000,
        noMapa: new Set(['ana']),
        naPorta: new Set(['ana']),
        clientes: [cliente({ slug: 'ana', statusConversa: 'resolvida', resolvedCut: 'cut-a' })],
      }),
    );
    expect(naPorta.remover).toEqual([{ canonico: 'ana', motivo: 'porta' }]);

    const memoria2 = criarMemoriaOcupacao();
    memoria2.carregada = true;
    memoria2.saidas.set(chaveSaida('bob', 'cut-b'), {
      canonico: 'bob',
      resolvedCut: 'cut-b',
      since: 0,
      fase: 'andando',
    });
    const timeout = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria: memoria2,
        now: 15_000,
        noMapa: new Set(['bob']),
        temPorta: false,
        clientes: [cliente({ slug: 'bob', statusConversa: 'resolvida', resolvedCut: 'cut-b' })],
      }),
    );
    expect(timeout.remover).toEqual([{ canonico: 'bob', motivo: 'timeout' }]);
  });

  it('reabrir cancela a saída e devolve o assento', () => {
    const memoria = criarMemoriaOcupacao();
    memoria.carregada = true;
    memoria.saidas.set(chaveSaida('ana', 'cut-a'), {
      canonico: 'ana',
      resolvedCut: 'cut-a',
      since: 0,
      fase: 'andando',
    });
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        now: 8_000,
        noMapa: new Set(['ana']),
        assentoAtual: new Map([['ana', null]]),
        clientes: [cliente({ slug: 'ana', statusConversa: 'aberta', zonaAutocenter: 'financeiro', ultimaAtividadeMs: 8000 })],
      }),
    );
    expect(plano.cancelarSaida).toEqual(['ana']);
    expect(plano.iniciarSaida).toEqual([]);
    expect(memoria.saidas.size).toBe(0);
    expect(plano.manter).toEqual([
      { canonico: 'ana', seatUid: 'seat-fin-balc-01', tileEspera: null, zona: 'financeiro' },
    ]);
  });
});

describe('regra dos 10 minutos (em atendimento)', () => {
  it('cliente ativo de vendas senta no balcão', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 })],
      }),
    );
    expect(plano.spawn).toEqual([
      { canonico: 'a', seatUid: 'seat-vnd-balc-01', tileEspera: null, zona: 'vendas' },
    ]);
  });

  it('cliente ativo de financeiro senta no balcão', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'financeiro', ultimaAtividadeMs: 999_000 })],
      }),
    );
    expect(plano.spawn).toEqual([
      { canonico: 'a', seatUid: 'seat-fin-balc-01', tileEspera: null, zona: 'financeiro' },
    ]);
  });

  it('cliente sem atividade há mais de 10 min vai para a espera da recepção', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        clientes: [
          cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 - 600_001 }),
          cliente({ slug: 'b', zonaAutocenter: 'financeiro', ultimaAtividadeMs: 1_000_000 - 700_000 }),
        ],
      }),
    );
    const por = Object.fromEntries(plano.spawn.map((s) => [s.canonico, s]));
    expect(por.a?.seatUid).toBe('seat-rec-1');
    expect(por.a?.zona).toBe('recepcao');
    expect(por.b?.seatUid).toBe('seat-rec-2');
    expect(por.b?.zona).toBe('recepcao');
  });

  it('cliente sem timestamp é tratado como não ativo', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'vendas' })],
      }),
    );
    expect(plano.spawn[0]?.seatUid).toBe('seat-rec-1');
    expect(plano.spawn[0]?.zona).toBe('recepcao');
  });

  it('atividade de exatamente 10 min atrás ainda é atendimento', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 - 600_000 })],
      }),
    );
    expect(plano.spawn[0]?.seatUid).toBe('seat-vnd-balc-01');
  });

  it('ativo sem assento livre no balcão espera na recepção', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        clientes: [
          cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 }),
          cliente({ slug: 'b', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 }),
        ],
        seatUids: ['seat-rec-1', 'seat-vnd-balc-01'],
      }),
    );
    const por = Object.fromEntries(plano.spawn.map((s) => [s.canonico, s]));
    expect(por.a?.seatUid).toBe('seat-vnd-balc-01');
    expect(por.b?.seatUid).toBe('seat-rec-1');
    expect(por.b?.zona).toBe('recepcao');
  });

  it('ativo mantém o assento do balcão no replanejamento', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        noMapa: new Set(['a']),
        assentoAtual: new Map([['a', 'seat-vnd-balc-01']]),
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 })],
      }),
    );
    expect(plano.manter).toEqual([
      { canonico: 'a', seatUid: 'seat-vnd-balc-01', tileEspera: null, zona: 'vendas' },
    ]);
  });

  it('quem sai do atendimento volta para a recepção no replanejamento', () => {
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        now: 1_000_000,
        noMapa: new Set(['a']),
        assentoAtual: new Map([['a', 'seat-vnd-balc-01']]),
        clientes: [cliente({ slug: 'a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 1_000_000 - 900_000 })],
      }),
    );
    expect(plano.manter).toEqual([
      { canonico: 'a', seatUid: 'seat-rec-1', tileEspera: null, zona: 'recepcao' },
    ]);
  });

  it('cliente resolvido com atividade recente continua saindo', () => {
    const memoria = criarMemoriaOcupacao();
    memoria.carregada = true;
    const plano = planejarOcupacaoAutocenter(
      baseEntrada({
        memoria,
        now: 5_000,
        noMapa: new Set(['ana']),
        clientes: [
          cliente({ slug: 'ana', statusConversa: 'resolvida', resolvedCut: 'cut-a', zonaAutocenter: 'vendas', ultimaAtividadeMs: 5_000 }),
        ],
      }),
    );
    expect(plano.iniciarSaida).toEqual([{ canonico: 'ana', resolvedCut: 'cut-a', since: 5_000 }]);
    expect(plano.spawn).toEqual([]);
  });
});

function mapaChao(n = 6): TileType[][] {
  return Array.from({ length: n }, () => Array.from({ length: n }, () => TileType.FLOOR_1));
}

function personagem(p: Partial<PersonagemOcupacao> & { id: number }): PersonagemOcupacao {
  return {
    seatId: null,
    tileCol: 1,
    tileRow: 1,
    x: 0,
    y: 0,
    dir: 0,
    path: [],
    moveProgress: 0,
    state: 'idle',
    isActive: false,
    isLeader: false,
    isPlayerControlled: false,
    pathLock: null,
    matrixEffect: null,
    matrixEffectTimer: 0,
    palette: 0,
    ...p,
  };
}

function escritorioFake(): EscritorioOcupavel & { added: number[] } {
  const seats = new Map(
    [
      ['seat-rec-1', 1, 1],
      ['seat-vnd-balc-01', 3, 1],
    ].map(([uid, col, row]) => [
      uid as string,
      { uid: uid as string, assigned: false, seatCol: col as number, seatRow: row as number, facingDir: 0 },
    ]),
  );
  const characters = new Map<number, PersonagemOcupacao>();
  characters.set(-9999, personagem({ id: -9999, isLeader: true, tileCol: 0, tileRow: 0 }));
  const added: number[] = [];
  const os: EscritorioOcupavel & { added: number[] } = {
    seats,
    characters,
    tileMap: mapaChao(),
    blockedTiles: new Set(),
    added,
    getLayout: () => ({
      furniture: [
        { uid: 'door-exit', col: 5, row: 5 },
        { uid: 'post-vnd', col: 2, row: 2 },
        { uid: 'post-rec', col: 1, row: 0 },
        { uid: 'seat-rec-1', col: 1, row: 1 },
        { uid: 'seat-vnd-balc-01', col: 3, row: 1 },
      ],
    }),
    addAgent(id, palette, _hue, seatId, _skip, folderName, spawnTile, allowFreeSeat = true) {
      if (characters.has(id)) return;
      added.push(id);
      let seat = seatId ? seats.get(seatId) : undefined;
      if (seat?.assigned && !allowFreeSeat) seat = undefined;
      if (seat && !seat.assigned) seat.assigned = true;
      const tile = seat
        ? { col: seat.seatCol, row: seat.seatRow }
        : (spawnTile ?? { col: 1, row: 1 });
      characters.set(
        id,
        personagem({
          id,
          palette: palette ?? 0,
          seatId: seat ? (seatId ?? null) : null,
          tileCol: tile.col,
          tileRow: tile.row,
          folderName,
          isActive: true,
          state: 'type',
        }),
      );
    },
    removeAgent(id) {
      const ch = characters.get(id);
      if (!ch || ch.matrixEffect === 'despawn') return;
      ch.matrixEffect = 'despawn';
      if (ch.seatId) {
        const seat = seats.get(ch.seatId);
        if (seat) seat.assigned = false;
      }
    },
  };
  return os;
}

describe('syncAutocenterOccupancy', () => {
  it('spawna aberto, segura resolvida no load, fixa hostess e atendente', () => {
    const os = escritorioFake();
    const memoria: MemoriaOcupacao = criarMemoriaOcupacao();
    syncAutocenterOccupancy(
      os,
      [
        cliente({ slug: 'fila', zonaAutocenter: 'recepcao' }),
        cliente({
          slug: 'feita',
          statusConversa: 'resolvida',
          resolvedCut: 'c0',
          zonaAutocenter: 'vendas',
        }),
        cliente({
          slug: 'venda',
          zonaAutocenter: 'vendas',
          responsavel: 'bia',
          responsavelNome: 'Bia Vendas',
        }),
        cliente({
          slug: 'venda-2',
          zonaAutocenter: 'vendas',
          responsavel: 'ana',
          responsavelNome: 'Ana Vendas',
        }),
      ],
      memoria,
      {
        now: 10,
        leaderId: -9999,
        idFor: (c) => (c === 'fila' ? 1 : c === 'venda' ? 2 : c === 'venda-2' ? 3 : 4),
        paletteFor: () => 3,
      },
    );
    expect(os.added.sort((a, b) => a - b)).toEqual([ATTENDANT_VENDAS_ID, 1, 2, 3]);
    expect(os.characters.has(4)).toBe(false);
    expect(os.characters.get(-9999)?.seatId).toBeNull();
    expect(os.characters.get(ATTENDANT_VENDAS_ID)?.folderName).toBe('Ana Vendas');
    expect(os.seats.get('seat-rec-1')?.assigned).toBe(true);
  });

  it('solta o assento, trava o caminho e não reagenda a mesma saída', () => {
    const os = escritorioFake();
    const memoria = criarMemoriaOcupacao();
    memoria.carregada = true;
    const opts = {
      now: 100,
      leaderId: -9999,
      idFor: () => 7,
      paletteFor: () => 1,
    };
    syncAutocenterOccupancy(
      os,
      [cliente({ slug: 'ana', zonaAutocenter: 'vendas', responsavel: 'ana', ultimaAtividadeMs: 100 })],
      memoria,
      opts,
    );
    const ch = os.characters.get(7)!;
    expect(ch.seatId).toBe('seat-vnd-balc-01');
    syncAutocenterOccupancy(
      os,
      [cliente({ slug: 'ana', zonaAutocenter: 'vendas', statusConversa: 'resolvida', resolvedCut: 'cut-a' })],
      memoria,
      { ...opts, now: 200 },
    );
    expect(ch.pathLock).toBe('exit');
    expect(ch.seatId).toBeNull();
    expect(ch.path.length).toBeGreaterThan(0);
    expect(ch.path[ch.path.length - 1]).toEqual({ col: 5, row: 5 });
    const pathRef = ch.path;
    syncAutocenterOccupancy(
      os,
      [cliente({ slug: 'ana', zonaAutocenter: 'vendas', statusConversa: 'resolvida', resolvedCut: 'cut-a' })],
      memoria,
      { ...opts, now: 500 },
    );
    expect(ch.path).toBe(pathRef);
    expect(ch.pathLock).toBe('exit');
  });

  it('timeout de saída cresce com o caminho', () => {
    expect(timeoutSaidaMs(10)).toBeGreaterThanOrEqual(15_000);
    expect(timeoutSaidaMs(50)).toBeGreaterThan(timeoutSaidaMs(10));
  });

  it('em espera não zera moveProgress indo ao mesmo destino', () => {
    const os = escritorioFake();
    os.tileMap = mapaChao(8);
    const memoria = criarMemoriaOcupacao();
    const id = 42;
    // 'wait' sem atividade recente espera na recepção; 'outro' ocupa o
    // único assento da recepção e 'wait' mantém o tile de espera (1,2).
    syncAutocenterOccupancy(
      os,
      [cliente({ slug: 'wait', canonico: 'wait', zonaAutocenter: 'vendas' })],
      memoria,
      {
        now: 1,
        leaderId: -9999,
        idFor: () => id,
        paletteFor: () => 1,
      },
    );
    const ch = os.characters.get(id)!;
    ch.seatId = null;
    ch.tileCol = 1;
    ch.tileRow = 2;
    ch.path = [
      { col: 1, row: 1 },
      { col: 1, row: 2 },
    ];
    ch.moveProgress = 0.4;
    syncAutocenterOccupancy(
      os,
      [
        cliente({ slug: 'wait', canonico: 'wait', zonaAutocenter: 'vendas' }),
        cliente({ slug: 'outro', canonico: 'outro', zonaAutocenter: 'vendas' }),
      ],
      memoria,
      {
        now: 2,
        leaderId: -9999,
        idFor: (c) => (c === 'wait' ? id : 43),
        paletteFor: () => 1,
      },
    );
    expect(ch.moveProgress).toBe(0.4);
  });
});
