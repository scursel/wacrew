import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { AncorasGruposStore } from '../storage/ancorasGruposStore.js';
import { BackfillGrupos } from './backfill-grupos.js';
import { CoordenadorHistorico } from './coordenador-historico.js';

it('não lê o histórico enquanto está desconectado', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-offline-'));
  try {
    const backfill = new BackfillGrupos({
      dataDir: dir,
      connected: () => false,
      slugOf: () => 'grupo',
      fetchHistoryBefore: async () => false,
      ancoras: { get: () => null } as unknown as AncorasGruposStore,
    });
    const internals = backfill as unknown as {
      estados: Map<string, unknown>;
      processar(jid: string): Promise<void>;
      lerMaisAntiga(slug: string): Promise<null>;
    };
    internals.estados.set('grupo@g.us', { status: 'pendente', totalTrazido: 0 });
    const ler = vi.spyOn(internals, 'lerMaisAntiga');
    await internals.processar('grupo@g.us');
    expect(ler).not.toHaveBeenCalled();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('backfill aguarda a operação de histórico que já começou no mesmo chat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-coordenado-'));
  try {
    const coordenadorHistorico = new CoordenadorHistorico();
    let liberar!: () => void;
    const espera = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const anterior = coordenadorHistorico.executar('grupo@g.us', () => espera);
    const backfill = new BackfillGrupos({
      dataDir: dir,
      connected: () => true,
      slugOf: () => 'grupo',
      fetchHistoryBefore: async () => false,
      coordenadorHistorico,
      ancoras: { get: () => null } as unknown as AncorasGruposStore,
    });
    const internals = backfill as unknown as {
      estados: Map<string, unknown>;
      processar(jid: string): Promise<void>;
      lerMaisAntiga(slug: string): Promise<null>;
    };
    internals.estados.set('grupo@g.us', { status: 'pendente', totalTrazido: 0 });
    const ler = vi.spyOn(internals, 'lerMaisAntiga');
    const atual = internals.processar('grupo@g.us');
    await Promise.resolve();
    expect(ler).not.toHaveBeenCalled();
    liberar();
    await anterior;
    await atual;
    expect(ler).toHaveBeenCalledTimes(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('grupo que falha sempre não bloqueia o grupo que sucede na fila', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'backfill-falha-'));
  try {
    const chamados: string[] = [];
    const backfill = new BackfillGrupos({
      dataDir: dir,
      connected: () => true,
      slugOf: (jid) => jid.replace('@g.us', ''),
      fetchHistoryBefore: async (jid) => {
        chamados.push(jid);
        if (jid === 'a@g.us') throw new Error('falha permanente');
        return true;
      },
      ancoras: {
        get: () => ({ id: 'anc', timestamp: new Date(Date.now() - 86_400_000).toISOString() }),
      } as unknown as AncorasGruposStore,
    });
    const internals = backfill as unknown as {
      estados: Map<string, unknown>;
      enfileirar(jid: string): void;
      bombear(): Promise<void>;
      lerMaisAntiga(slug: string): Promise<null>;
      esperarPagina(slug: string | undefined, id: string | null, anterior: string): Promise<void>;
    };
    internals.estados.set('a@g.us', { status: 'pendente', totalTrazido: 0 });
    internals.estados.set('b@g.us', { status: 'pendente', totalTrazido: 0 });
    internals.lerMaisAntiga = async () => null;
    internals.esperarPagina = async () => {};
    internals.enfileirar('a@g.us');
    internals.enfileirar('b@g.us');
    const inicio = Date.now();
    const pump = internals.bombear();
    while (!chamados.includes('b@g.us') && Date.now() - inicio < 8_000) {
      await new Promise((r) => setTimeout(r, 50));
    }
    // Sem delay de backoff na fila: B é processado logo após A falhar (não espera os 30s).
    expect(chamados).toContain('b@g.us');
    expect(Date.now() - inicio).toBeLessThan(8_000);
    // A falha de A foi reagendada fora da fila; stop() cancela timers e solta o pump.
    const pendentes = (backfill as unknown as { retries: Map<string, unknown> }).retries;
    backfill.stop();
    expect(pendentes.size).toBe(0);
    await pump;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
