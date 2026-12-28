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

it('o nome da agenda substitui o apelido, acompanha renomeações e vence nos dois identificadores', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'contatos-'));
  try {
    const store = new ContactStore(dir);
    store.merge({ phone: '5511', name: 'M' });
    store.mergeContact({ id: '123@lid', notify: 'Mari' });
    store.mergeContact({ id: '123@lid', name: 'Maria Oficina' });
    expect(store.snapshot().contacts['123']?.name).toBe('Maria Oficina');
    await store.flush();

    const restored = new ContactStore(dir);
    await restored.load();
    restored.mergeLidPn('123@lid', '5511@s.whatsapp.net');
    expect(restored.snapshot().contacts['5511']?.name).toBe('Maria Oficina');
    restored.mergeContact({ id: '5511@s.whatsapp.net', name: 'Maria Recepção' });
    restored.mergeContact({ id: '123@lid', notify: 'M', verifiedName: 'Loja' });
    restored.mergeContact({ id: '123@lid', name: '123@lid' });
    restored.mergeContact({ id: '5511@s.whatsapp.net', name: '+55 (11) 98888-1234' });
    expect(restored.snapshot().contacts['123']?.name).toBe('Maria Recepção');
    expect(restored.snapshot().contacts['5511']?.name).toBe('Maria Recepção');
    await restored.flush();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
