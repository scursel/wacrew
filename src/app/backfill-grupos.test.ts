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
