import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ContactStore } from './contactStore.js';

it('funde entradas previamente independentes de LID e telefone', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'contatos-'));
  const store = new ContactStore(dir);
  store.merge({ lid: '123', name: 'Maria' });
  store.merge({ phone: '5511' });
  store.merge({ lid: '123', phone: '5511' });
  expect(store.lidsWithoutPhone()).toEqual([]);
  expect(store.phoneOf('123')).toBe('5511');
  expect(store.snapshot().contacts['5511']?.name).toBe('Maria');
  await store.flush();
  await rm(dir, { recursive: true, force: true });
});
