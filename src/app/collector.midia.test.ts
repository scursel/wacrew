import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import type { GroupConfig } from '../config/groups.js';
import type { InboundMessage, MessageRecord } from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import { FileStore } from '../storage/fileStore.js';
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
  const overlays: Array<{ slug: string; targetId: string; mediaPath: string }> = [];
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
    saveMediaPath: async (slug: string, o: { targetId: string; mediaPath: string }) => {
      overlays.push({ slug, ...o });
    },
  } as unknown as MessageStore;
  const groups = { isWatched: () => true } as unknown as GroupConfig;
  return { store, groups, gravados, salvas, overlays };
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('Collector mídia com timeout e retry', () => {
  it('download pendurado grava o registro na hora com marcador e reenvia para o overlay', async () => {
    let tentativas = 0;
    const { store, groups, gravados, overlays } = fakeStore();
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
    // Registro JÁ gravado (mensagem/caption não somem num reinício), sem mediaPath.
    expect(gravados).toHaveLength(1);
    expect(gravados[0]?.mediaPath).toBeNull();
    expect(gravados[0]?.mediaPendente).toMatchObject({
      kind: 'image',
      fileName: expect.stringContaining('.jpg'),
    });
    for (let i = 0; i < 50 && overlays.length === 0; i += 1) await espera(10);
    expect(tentativas).toBeGreaterThanOrEqual(2);
    expect(overlays).toHaveLength(1);
    expect(overlays[0]?.mediaPath).toContain('/image/');
    expect(gravados).toHaveLength(1); // retry não duplica o registro
  });

  it('falha no download grava pendente e ao reenviar anexa overlay com a mídia', async () => {
    let tentativas = 0;
    const { store, groups, gravados, overlays } = fakeStore();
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
    expect(gravados).toHaveLength(1);
    expect(gravados[0]?.mediaPath).toBeNull();
    for (let i = 0; i < 50 && overlays.length === 0; i += 1) await espera(10);
    expect(overlays[0]?.mediaPath).toContain('/image/');
  });

  describe('reinício simulado em disco real', () => {
    const dirs: string[] = [];
    afterEach(async () => {
      while (dirs.length) await rm(dirs.pop()!, { recursive: true, force: true });
    });

    it('redelivery com download OK anexa overlay em vez de perder a mídia', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'wac-midia-restart-'));
      dirs.push(dir);
      const groups = { isWatched: () => true } as unknown as GroupConfig;
      const tempos = { midiaTimeoutMs: 50, midiaRetryMs: 30_000 };
      const c1 = new Collector(new FileStore(dir), groups, {} as PresenceStore, undefined, tempos);
      const mFalha = msg({
        media: {
          kind: 'image',
          mimetype: 'image/jpeg',
          fileExtension: 'jpg',
          download: async () => {
            throw new Error('rede');
          },
        },
      });
      await c1.handle(mFalha);
      const raw1 = await readFile(join(dir, mFalha.conversationSlug, 'messages.jsonl'), 'utf8');
      const pendente = JSON.parse(raw1.trim()) as MessageRecord;
      expect(pendente.mediaPath).toBeNull();
      expect(pendente.mediaPendente?.fileName).toContain('.jpg');

      // "Reinício": instâncias novas, sem memória do retry pendente; redelivery
      // do mesmo id agora com download OK precisa anexar o overlay (não descartar).
      const c2 = new Collector(new FileStore(dir), groups, {} as PresenceStore, undefined, tempos);
      const mOk = msg({
        media: {
          kind: 'image',
          mimetype: 'image/jpeg',
          fileExtension: 'jpg',
          download: async () => Readable.from([Buffer.from('ok')]),
        },
      });
      await c2.handle(mOk);
      const raw2 = await readFile(join(dir, mFalha.conversationSlug, 'messages.jsonl'), 'utf8');
      expect(raw2.trim().split('\n')).toHaveLength(1);
      const overlayRaw = await readFile(join(dir, mFalha.conversationSlug, 'media.jsonl'), 'utf8');
      const overlay = JSON.parse(overlayRaw.trim()) as { targetId: string; mediaPath: string };
      expect(overlay.targetId).toBe(mOk.id);
      expect(overlay.mediaPath).toBe(
        `${mOk.conversationSlug}/image/${pendente.mediaPendente?.fileName}`,
      );
    });

    it('sucesso no retry anexa media.jsonl (overlay) sem duplicar o messages.jsonl', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'wac-midia-restart-'));
      dirs.push(dir);
      const groups = { isWatched: () => true } as unknown as GroupConfig;
      let tentativas = 0;
      const c = new Collector(new FileStore(dir), groups, {} as PresenceStore, undefined, {
        midiaRetryMs: 5,
      });
      const m = msg({
        media: {
          kind: 'image',
          mimetype: 'image/jpeg',
          fileExtension: 'jpg',
          download: async () => {
            tentativas += 1;
            if (tentativas === 1) throw new Error('rede');
            return Readable.from([Buffer.from('ok')]);
          },
        },
      });
      await c.handle(m);
      const sidecar = join(dir, m.conversationSlug, 'media.jsonl');
      let linha = '';
      for (let i = 0; i < 50 && !linha; i += 1) {
        await espera(10);
        linha = await readFile(sidecar, 'utf8').catch(() => '');
      }
      const overlay = JSON.parse(linha.trim()) as { targetId: string; mediaPath: string };
      expect(overlay.targetId).toBe(m.id);
      expect(overlay.mediaPath).toContain('/image/');
      const raw = await readFile(join(dir, m.conversationSlug, 'messages.jsonl'), 'utf8');
      expect(raw.trim().split('\n')).toHaveLength(1);
    });
  });
});
