import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import type { ContactStore } from '../storage/contactStore.js';
import { BaileysGateway } from './gateway.js';

it('cita mensagem recente no mesmo contato LID/telefone e recusa outro chat', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-citar-'));
  const gateway = new BaileysGateway(join(dir, 'auth'), dir);
  const fake = gateway as unknown as {
    sock: unknown;
    contacts: ContactStore;
    recebidasRecentes: Map<string, unknown[]>;
  };
  const enviar = vi.fn().mockResolvedValue(undefined);
  fake.sock = { sendMessage: enviar };
  fake.contacts.mergeLidPn('123@lid', '5511@s.whatsapp.net');
  const mensagem = { key: { id: 'm1', remoteJid: '123:4@lid' }, message: { conversation: 'oi' } };
  fake.recebidasRecentes.set('123:4@lid', [mensagem]);
  await gateway.sendText('5511@s.whatsapp.net', 'resposta', undefined, undefined, 'm1');
  expect(enviar).toHaveBeenCalledWith(
    '5511@s.whatsapp.net',
    { text: 'resposta' },
    { quoted: mensagem },
  );
  await expect(
    gateway.sendText('5522@s.whatsapp.net', 'x', undefined, undefined, 'm1'),
  ).rejects.toThrow('histórico recente');
  expect(enviar).toHaveBeenCalledTimes(1);
  await fake.contacts.flush();
  await rm(dir, { recursive: true, force: true });
});
