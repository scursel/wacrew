import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const base = await vi.hoisted(async () => {
  const { mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = await mkdtemp(join(tmpdir(), 'wa-midia-overlay-'));
  const data = join(tmp, 'data');
  const slug = 'dm-5511999999999';
  await mkdir(join(data, slug), { recursive: true });
  const rec = (o: Record<string, unknown>) =>
    `${JSON.stringify({
      id: 'm',
      timestamp: '2026-12-21T12:00:00.000Z',
      group: 'Fulano',
      groupJid: '5511999999999@s.whatsapp.net',
      sender: '5511888888888@s.whatsapp.net',
      senderName: 'Você',
      fromMe: false,
      type: 'image',
      text: 'foto',
      quotedText: null,
      mediaPath: null,
      ...o,
    })}\n`;
  await writeFile(
    join(data, slug, 'messages.jsonl'),
    rec({
      id: 'resolvida',
      mediaPendente: { kind: 'image', mimetype: 'image/jpeg', fileExtension: 'jpg', fileName: 'a.jpg', tentativas: 0 },
    }) +
      rec({ id: 'pendente', mediaPendente: { kind: 'image', mimetype: 'image/jpeg', fileExtension: 'jpg', fileName: 'c.jpg', tentativas: 0 } }) +
      rec({ id: 'direta', mediaPath: `${slug}/image/b.jpg` }) +
      rec({
        id: 'apagada',
        mediaPendente: { kind: 'image', mimetype: 'image/jpeg', fileExtension: 'jpg', fileName: 'd.jpg', tentativas: 0 },
      }) +
      rec({ id: 'irmao-overlay', mediaPendente: { kind: 'audio', mimetype: 'audio/ogg', fileExtension: 'ogg', fileName: 'v.ogg', tentativas: 0 } }),
  );
  await writeFile(
    join(data, slug, 'media.jsonl'),
    `${JSON.stringify({ targetId: 'resolvida', mediaPath: `${slug}/image/a.jpg` })}\n` +
      `${JSON.stringify({ targetId: 'irmao-overlay', mediaPath: `${slug}-irmao/audio/v.ogg` })}\n`,
  );
  await writeFile(
    join(data, slug, 'deletes.jsonl'),
    `${JSON.stringify({ targetId: 'apagada', by: null, timestamp: '2026-12-21T12:01:00.000Z' })}\n`,
  );
  await mkdir(join(data, `${slug}-irmao`, 'transcripts'), { recursive: true });
  await writeFile(join(data, `${slug}-irmao`, 'transcripts', 'v.ogg.txt'), 'transcrito no irmao\n');
  process.env.WAC_DATA_DIR = data;
  return { tmp, slug };
});

const { readGroupMessages, readGroupRecords } = await import('./data');

afterAll(async () => rm(base.tmp, { recursive: true, force: true }));

describe('readGroupMessages aplica overlay de media.jsonl', () => {
  it('overlay vence mediaPath null e some o marcador; pendente sem overlay mantém mediaPendente', async () => {
    const views = await readGroupMessages(base.slug);
    const por = new Map(views.map((v) => [v.id, v]));
    expect(por.get('resolvida')?.mediaPath).toBe(`${base.slug}/image/a.jpg`);
    expect(por.get('resolvida')?.mediaPendente).toBeUndefined();
    expect(por.get('pendente')?.mediaPath).toBeNull();
    expect(por.get('pendente')?.mediaPendente).toBeTruthy();
    expect(por.get('direta')?.mediaPath).toBe(`${base.slug}/image/b.jpg`);
  });
});

describe('readGroupRecords aplica overlay de media.jsonl sem mutar o cache', () => {
  it('records veem o mediaPath do overlay e o marcador some', async () => {
    const regs = await readGroupRecords(base.slug);
    const por = new Map(regs.map((r) => [r.id, r]));
    expect(por.get('resolvida')?.mediaPath).toBe(`${base.slug}/image/a.jpg`);
    expect(por.get('resolvida')?.mediaPendente).toBeUndefined();
    expect(por.get('pendente')?.mediaPendente).toBeTruthy();
    // segunda leitura (cache por mtime) não traz resíduo da primeira
    const regs2 = await readGroupRecords(base.slug);
    expect(new Map(regs2.map((r) => [r.id, r])).get('resolvida')?.mediaPendente).toBeUndefined();
  });
});

describe('readGroupMessages esconde mediaPendente de mensagem apagada', () => {
  it('deletes.jsonl remove mediaPendente da view', async () => {
    const views = await readGroupMessages(base.slug);
    const apagada = views.find((v) => v.id === 'apagada');
    expect(apagada?.deleted).toBe(true);
    expect(apagada?.mediaPendente).toBeUndefined();
  });
});

describe('readGroupMessages lê transcrição da mídia resolvida por overlay de irmão', () => {
  it('transcript vem da pasta do grupo da mídia (não do chat principal)', async () => {
    const views = await readGroupMessages(base.slug);
    const irmao = views.find((v) => v.id === 'irmao-overlay');
    expect(irmao?.mediaPath).toBe(`${base.slug}-irmao/audio/v.ogg`);
    expect(irmao?.mediaPendente).toBeUndefined();
    expect(irmao?.transcript).toBe('transcrito no irmao');
  });
});
