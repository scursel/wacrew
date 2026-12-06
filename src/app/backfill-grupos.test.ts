import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { AncorasGruposStore } from '../storage/ancorasGruposStore.js';
import { BackfillGrupos } from './backfill-grupos.js';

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
