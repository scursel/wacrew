import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InboundMessage } from '../core/message.js';
import { BaileysGateway } from './gateway.js';

type Priv = { sock: unknown; echoSent(jid: string, sent: unknown): void };

async function makeGateway() {
  const base = await mkdtemp(join(tmpdir(), 'wac-gw-echo-'));
  await mkdir(join(base, 'auth'));
  await mkdir(join(base, 'data'));
  const gw = new BaileysGateway(join(base, 'auth'), join(base, 'data'));
  (gw as unknown as Priv).sock = { user: { id: '5511888888888:2@s.whatsapp.net' } };
  return gw;
}

describe('dedup por chat+id no gateway', () => {
  it('mesmo id em chats diferentes é emitido nos dois; repetido no mesmo chat é ignorado', async () => {
    const gw = await makeGateway();
    const vistas: InboundMessage[] = [];
    gw.onMessage((m) => vistas.push(m));
    const sent = (remoteJid: string) => ({
      key: { remoteJid, fromMe: true, id: '3EB0CCCCCCCCCCCCCCCCCC' },
      message: { conversation: 'oi' },
      messageTimestamp: 1_700_000_000,
    });
    (gw as unknown as Priv).echoSent(
      '5511999999999@s.whatsapp.net',
      sent('5511999999999@s.whatsapp.net'),
    );
    (gw as unknown as Priv).echoSent(
      '5511999999999@s.whatsapp.net',
      sent('5511999999999@s.whatsapp.net'),
    );
    (gw as unknown as Priv).echoSent(
      '5511888888888@s.whatsapp.net',
      sent('5511888888888@s.whatsapp.net'),
    );
    const chats = vistas.map((v) => v.conversationSlug);
    expect(chats).toHaveLength(2);
    expect(new Set(chats).size).toBe(2);
  });
});

describe('eco do próprio envio', () => {
  it('mensagem que o coletor mesmo enviou sai com origem coletor (mesmo com id de cliente web)', async () => {
    const gw = await makeGateway();
    const vistas: InboundMessage[] = [];
    gw.onMessage((m) => vistas.push(m));
    (gw as unknown as Priv).echoSent('5511999999999@s.whatsapp.net', {
      key: {
        remoteJid: '5511999999999@s.whatsapp.net',
        fromMe: true,
        id: '3EB0AAAAAAAAAAAAAAAAAA',
      },
      message: { conversation: 'oi' },
      messageTimestamp: 1_700_000_000,
    });
    expect(vistas).toHaveLength(1);
    expect(vistas[0]?.origem).toBe('coletor');
  });
  it('envio do painel sai carimbado com ator e usuario', async () => {
    const gw = await makeGateway();
    const vistas: InboundMessage[] = [];
    gw.onMessage((m) => vistas.push(m));
    (gw as unknown as Priv).echoSent(
      '5511999999999@s.whatsapp.net',
      {
        key: {
          remoteJid: '5511999999999@s.whatsapp.net',
          fromMe: true,
          id: '3EB0BBBBBBBBBBBBBBBBBB',
        },
        message: { conversation: 'oi' },
        messageTimestamp: 1_700_000_000,
      },
      { ator: 'painel', usuario: 'ana' },
    );
    expect(vistas[0]).toMatchObject({ origem: 'coletor', ator: 'painel', usuario: 'ana' });
  });
});

describe('eco pendente após queda de socket', () => {
  it('envio sem socket fica pendente e é reconciliado ao reconectar', async () => {
    const gw = await makeGateway();
    const vistas: InboundMessage[] = [];
    gw.onMessage((m) => vistas.push(m));
    (gw as unknown as Priv).sock = null;
    (gw as unknown as Priv).echoSent('5511999999999@s.whatsapp.net', {
      key: {
        remoteJid: '5511999999999@s.whatsapp.net',
        fromMe: true,
        id: '3EB0PENDENTE0000000001',
      },
      message: { conversation: 'sumiu?' },
      messageTimestamp: 1_700_000_000,
    });
    expect(vistas).toHaveLength(0);
    (gw as unknown as Priv).sock = { user: { id: '5511888888888:2@s.whatsapp.net' } };
    await (
      gw as unknown as { reconciliarEnviosPendentes(): Promise<void> }
    ).reconciliarEnviosPendentes();
    expect(vistas).toHaveLength(1);
    expect(vistas[0]?.id).toBe('3EB0PENDENTE0000000001');
    expect(vistas[0]?.origem).toBe('coletor');
  });

  it('envio pendente sobrevive a reinício do gateway (arquivo)', async () => {
    const gw = await makeGateway();
    (gw as unknown as Priv).sock = null;
    (gw as unknown as Priv).echoSent('5511999999999@s.whatsapp.net', {
      key: {
        remoteJid: '5511999999999@s.whatsapp.net',
        fromMe: true,
        id: '3EB0PERSISTE0000000001',
      },
      message: { conversation: 'persistiu' },
      messageTimestamp: 1_700_000_000,
    });
    await new Promise((r) => setTimeout(r, 20));
    const base = join(
      (gw as unknown as { enviosPendentesPath: string }).enviosPendentesPath,
      '..',
      '..',
    );
    const gw2 = new BaileysGateway(join(base, 'auth'), join(base, 'data'));
    await (
      gw2 as unknown as { carregarEnviosPendentes(): Promise<void> }
    ).carregarEnviosPendentes();
    const vistas: InboundMessage[] = [];
    gw2.onMessage((m) => vistas.push(m));
    (gw2 as unknown as Priv).sock = { user: { id: '5511888888888:2@s.whatsapp.net' } };
    await (
      gw2 as unknown as { reconciliarEnviosPendentes(): Promise<void> }
    ).reconciliarEnviosPendentes();
    expect(vistas.map((v) => v.id)).toEqual(['3EB0PERSISTE0000000001']);
  });
});
