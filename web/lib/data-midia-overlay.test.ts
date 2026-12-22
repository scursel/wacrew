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
      rec({ id: 'direta', mediaPath: `${slug}/image/b.jpg` }),
  );
  await writeFile(
    join(data, slug, 'media.jsonl'),
    `${JSON.stringify({ targetId: 'resolvida', mediaPath: `${slug}/image/a.jpg` })}\n`,
  );
  process.env.WAC_DATA_DIR = data;
  return { tmp, slug };
});

const { readGroupMessages } = await import('./data');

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
