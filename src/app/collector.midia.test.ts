import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { GroupConfig } from '../config/groups.js';
import type { InboundMessage, MessageRecord } from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import type { PresenceStore } from '../storage/presenceStore.js';
import { Collector } from './collector.js';

function msg(over: Partial<InboundMessage> = {}): InboundMessage {
  return {
    id: 'ID1',
    groupJid: '5511999999999@s.whatsapp.net',
    groupName: 'Fulano',
    isDirect: true,
    conversationSlug: 'dm-5511999999999',
    sender: '5511888888888@s.whatsapp.net',
    senderName: 'Você',
    fromMe: false,
    timestamp: new Date('2026-12-21T12:00:00Z'),
    type: 'image',
    text: 'foto',
    quotedText: null,
    quotedSender: null,
    media: {
      kind: 'image',
      mimetype: 'image/jpeg',
      fileExtension: 'jpg',
      download: async () => Readable.from([Buffer.from('abc')]),
    },
    ...over,
  };
}

function fakeStore(onSaveRecord?: (r: MessageRecord) => void) {
  const gravados: MessageRecord[] = [];
  const salvas: string[] = [];
  const store = {
    hasMedia: async () => false,
    saveMedia: async (slug: string, kind: string, file: string, data: Readable) => {
      for await (const _ of data) {
        /* consome */
      }
      salvas.push(`${slug}/${kind}/${file}`);
      return `${slug}/${kind}/${file}`;
    },
    saveRecord: async (_slug: string, r: MessageRecord) => {
      gravados.push(r);
      onSaveRecord?.(r);
      return true;
    },
  } as unknown as MessageStore;
  const groups = { isWatched: () => true } as unknown as GroupConfig;
  return { store, groups, gravados, salvas };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Collector mídia com timeout e retry', () => {
  it('download pendurado não é salvo como mediaPath null permanente e é reenviado', async () => {
    let tentativas = 0;
    const { store, groups, gravados } = fakeStore();
    const c = new Collector(store, groups, {} as PresenceStore, undefined, {
      midiaTimeoutMs: 20,
      midiaRetryMs: 5,
      midiaMaxTentativas: 4,
    });
    const m = msg({
      media: {
        kind: 'image',
        mimetype: 'image/jpeg',
        fileExtension: 'jpg',
        download: () => {
          tentativas += 1;
          if (tentativas === 1) return new Promise<Readable>(() => {}); // pendurado
          return Promise.resolve(Readable.from([Buffer.from('ok')]));
        },
      },
    });
    await c.handle(m);
    expect(gravados).toHaveLength(0); // pendente, não gravou null
    for (let i = 0; i < 50 && gravados.length === 0; i += 1) await espera(10);
    expect(tentativas).toBeGreaterThanOrEqual(2);
    expect(gravados[0]?.mediaPath).toContain('/image/');
    expect(gravados[0]?.mediaPath).not.toBeNull();
  });

  it('falha no download fica pendente e ao reenviar grava com a mídia', async () => {
    let tentativas = 0;
    const { store, groups, gravados } = fakeStore();
    const c = new Collector(store, groups, {} as PresenceStore, undefined, {
      midiaRetryMs: 10,
    });
    const m = msg({
      media: {
        kind: 'image',
        mimetype: 'image/jpeg',
        fileExtension: 'jpg',
        download: async () => {
          tentativas += 1;
          if (tentativas === 1) throw new Error('rede');
          return Readable.from([Buffer.from('retry ok')]);
        },
      },
    });
    await c.handle(m);
    expect(gravados).toHaveLength(0);
    for (let i = 0; i < 50 && gravados.length === 0; i += 1) await espera(10);
    expect(gravados[0]?.mediaPath).toContain('/image/');
  });
});
