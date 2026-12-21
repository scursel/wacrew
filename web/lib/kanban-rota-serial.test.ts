import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dir: string;
let route: typeof import('../app/api/kanban/route');
let store: typeof import('./kanban-store');

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wac-kanban-rota-'));
  vi.stubEnv('WAC_DATA_DIR', dir);
  vi.stubEnv('DATA_DIR', dir);
  vi.resetModules();
  store = await import('./kanban-store');
  route = await import('../app/api/kanban/route');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetModules();
  await rm(dir, { recursive: true, force: true });
});

const post = (body: unknown) =>
  new Request('http://localhost/api/kanban', { method: 'POST', body: JSON.stringify(body) });



describe('POST /api/kanban serializado', () => {
  it('mover + renomear concorrentes preservam ambos', async () => {
    const inicial = await store.readKanban();
    const col = inicial.colunas[0]!.id;
    const criar = await route.POST(post({ acao: 'criar', nome: 'VIP' }));
    const after = ((await criar.json()) as { state: import('./kanban').KanbanState }).state;
    const vip = after.colunas.find((c) => c.nome === 'VIP')!.id;
    expect(vip).not.toBe(col);

    // Dispara as duas em paralelo: sem serialização, a última escrita apaga a outra.
    const [m, r] = await Promise.all([
      route.POST(post({ acao: 'mover', slug: 'grupo-a', colunaId: vip })),
      route.POST(post({ acao: 'renomear', colunaId: vip, nome: 'Muito VIP' })),
    ]);
    expect(m.status).toBe(200);
    expect(r.status).toBe(200);

    const final = await store.readKanban();
    expect(final.cartoes['grupo-a']).toBe(vip);
    expect(final.colunas.find((c) => c.id === vip)?.nome).toBe('Muito VIP');
  });
});
