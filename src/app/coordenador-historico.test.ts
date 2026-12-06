import { afterEach, expect, it, vi } from 'vitest';
import { CoordenadorHistorico } from './coordenador-historico.js';
import { Reconciler, type ReconcilerResumo } from './reconciler.js';
import type { Buraco } from './reconciler-core.js';

afterEach(() => vi.useRealTimers());

it('serializa o mesmo chat inclusive durante a espera da página, sem bloquear outros chats', async () => {
  vi.useFakeTimers();
  const c = new CoordenadorHistorico();
  let liberar!: () => void;
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const ordem: string[] = [];
  const primeiro = c.executar(
    'a',
    async () => {
      ordem.push('reconciliar');
      await espera;
      return true;
    },
    (ok) => (ok ? 45_000 : 0),
  );
  const segundo = c.executar('a', async () => {
    ordem.push('backfill');
  });
  const outro = c.executar('b', async () => {
    ordem.push('outro');
  });
  await outro;
  expect(ordem).toEqual(['reconciliar', 'outro']);
  liberar();
  await primeiro;
  await vi.advanceTimersByTimeAsync(44_999);
  expect(ordem).toEqual(['reconciliar', 'outro']);
  await vi.advanceTimersByTimeAsync(1);
  await segundo;
  expect(ordem).toEqual(['reconciliar', 'outro', 'backfill']);
});

it('libera a fila após uma falha', async () => {
  const c = new CoordenadorHistorico();
  const primeiro = c.executar('a', async () => {
    throw new Error('erro');
  });
  const segundo = c.executar('a', async () => 'ok');
  await expect(primeiro).rejects.toThrow('erro');
  await expect(segundo).resolves.toBe('ok');
});

it('o reconciliador revalida o backfill depois de aguardar a exclusão do chat', async () => {
  const c = new CoordenadorHistorico();
  let liberar!: () => void;
  const espera = new Promise<void>((resolve) => {
    liberar = resolve;
  });
  const ocupado = c.executar('grupo@g.us', () => espera);
  let ativo = false;
  const fetchHistoryBefore = vi.fn().mockResolvedValue(true);
  const reconciler = new Reconciler({
    dataDir: '/tmp',
    connected: () => true,
    refreshGroups: async () => {},
    lastActivityOf: () => null,
    watchedEntries: () => [],
    phoneOf: () => null,
    avatarUrl: async () => null,
    saveAvatarDm: async () => false,
    coordenadorHistorico: c,
    backfillEmAndamento: () => ativo,
    fetchHistoryBefore,
  });
  const resumo: ReconcilerResumo = {
    executadoEm: '',
    conectado: true,
    chatsVerificados: 0,
    pedidosBackfill: 0,
    aguardandoAncora: [],
    duplicatasFundidas: 0,
    avataresAtualizados: 0,
  };
  const buraco: Extract<Buraco, { tipo: 'com_ancora' }> = {
    tipo: 'com_ancora',
    ancora: { id: 'x', timestampMs: 1, fromMe: false, sender: '' },
  };
  const internals = reconciler as unknown as {
    pedirBackfill(
      jid: string,
      slug: string,
      buraco: Extract<Buraco, { tipo: 'com_ancora' }>,
      resumo: ReconcilerResumo,
    ): Promise<void>;
  };
  const pedido = internals.pedirBackfill('grupo@g.us', 'grupo', buraco, resumo);
  ativo = true;
  liberar();
  await ocupado;
  await pedido;
  expect(fetchHistoryBefore).not.toHaveBeenCalled();
  expect(resumo.pedidosBackfill).toBe(0);
});
