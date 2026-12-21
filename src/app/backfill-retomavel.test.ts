import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { AncorasGruposStore } from '../storage/ancorasGruposStore.js';
import { BackfillGrupos } from './backfill-grupos.js';

function criar(dir: string, fetchHistoryBefore: () => Promise<boolean>) {
  return new BackfillGrupos({
    dataDir: dir,
    connected: () => true,
    slugOf: () => 'grupo',
    fetchHistoryBefore,
    ancoras: {
      get: () => ({ id: 'ancora-1', timestampMs: Date.now(), fromMe: false, sender: 'x' }),
    } as unknown as AncorasGruposStore,
  });
}

type Internals = {
  estados: Map<string, { status: string; ancoraTentada?: string }>;
  falhas: Map<string, number>;
  enfileirar(jid: string): void;
  processarInterno(jid: string): Promise<void>;
  esperarPagina(...args: unknown[]): Promise<void>;
  lerMaisAntiga(
    slug: string,
  ): Promise<{ id: string; timestampMs: number; fromMe: boolean; sender: string } | null>;
};

it('5 falhas transitórias mantêm pendente e a retomada só conclui com página vazia real', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-retomavel-'));
  try {
    const jid = 'grupo@g.us';
    let chamadas = 0;
    const backfill = criar(dir, async () => {
      chamadas++;
      throw new Error('rede caiu');
    });
    const int = backfill as unknown as Internals;
    const enfileirados: string[] = [];
    int.enfileirar = (j) => {
      enfileirados.push(j);
    };
    int.esperarPagina = async () => {};
    int.lerMaisAntiga = async () => ({
      id: 'ancora-1',
      timestampMs: Date.now(),
      fromMe: false,
      sender: 'x',
    });
    // Sem esperar o delay de backoff (1s..16s): o timer é unref e só atrasa o teste.
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
      void fn();
      return { unref() {} } as unknown as NodeJS.Timeout;
    }) as typeof setTimeout);
    int.estados.set(jid, { status: 'pendente', totalTrazido: 0 });

    for (let i = 1; i <= 5; i++) {
      await int.processarInterno(jid);
      expect(int.estados.get(jid)?.status).toBe('pendente');
      expect(int.falhas.get(jid)).toBe(i);
    }
    expect(chamadas).toBe(5);
    expect(enfileirados.length).toBe(5);
    vi.restoreAllMocks();

    // Persistiu pendente (não sem_resposta) para retomar no próximo boot.
    const salvo = JSON.parse(await readFile(join(dir, '.backfill-grupos.json'), 'utf8')) as {
      grupos: Record<string, { status: string }>;
    };
    expect(salvo.grupos[jid]?.status).toBe('pendente');

    // Retomada: nova instância carrega pendente e um pedido bem-sucedido avança.
    const retomada = criar(dir, async () => {
      chamadas++;
      return true;
    });
    const int2 = retomada as unknown as Internals;
    await retomada.start();
    expect(int2.estados.get(jid)?.status).toBe('pendente');
    const enfileirados2: string[] = [];
    int2.enfileirar = (j) => {
      enfileirados2.push(j);
    };
    int2.esperarPagina = async () => {};
    int2.lerMaisAntiga = async () => null;

    await int2.processarInterno(jid);
    expect(chamadas).toBe(6);
    expect(int2.falhas.size).toBe(0);
    expect(int2.estados.get(jid)?.status).toBe('pedindo');
    expect(int2.estados.get(jid)?.ancoraTentada).toBe('ancora-1');
    expect(enfileirados2).toEqual([jid]);

    // Só a resposta vazia real (mesma âncora, sem novidade) conclui.
    int2.lerMaisAntiga = async () => ({
      id: 'ancora-1',
      timestampMs: Date.now(),
      fromMe: false,
      sender: 'x',
    });
    await int2.processarInterno(jid);
    expect(int2.estados.get(jid)?.status).toBe('sem_resposta');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
