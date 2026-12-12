import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// .kanban.json deriva de DATA_DIR (import de ./paths): env antes do import dinâmico.
let tmp: string;
let store: typeof import('./kanban-store');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-kanban-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  store = await import('./kanban-store');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('kanban-store multi-linha', () => {
  it('cartões guardam a chave composta; a padrão continua no slug legado byte a byte', async () => {
    await writeFile(join(tmp, 'data', '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    await store.writeKanban({
      colunas: [{ id: 'c1', nome: 'Entrada' }, { id: 'c2', nome: 'Fechado' }],
      cartoes: { 'oficina--dm-1': 'c2', 'dm-2': 'c2' },
    });
    const lido = await store.readKanban();
    expect(lido.cartoes['oficina--dm-1']).toBe('c2');
    expect(lido.cartoes['dm-2']).toBe('c2');
    expect(lido.cartoes['oficina-dm-1']).toBeUndefined();
  });
});
