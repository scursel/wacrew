import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispararWebPushCollector, limparCacheVapid, obterChavesVapid } from './web-push.js';

describe('web-push collector', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-push-'));
    limparCacheVapid();
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
  });

  afterEach(async () => {
    limparCacheVapid();
    await rm(dir, { recursive: true, force: true });
  });

  it('gera e persiste chaves VAPID uma única vez em .vapid-keys.json', async () => {
    const a = await obterChavesVapid(dir);
    expect(a.publicKey.length).toBeGreaterThan(20);
    expect(a.privateKey.length).toBeGreaterThan(20);
    limparCacheVapid();
    const b = await obterChavesVapid(dir);
    expect(b.publicKey).toBe(a.publicKey);
    expect(b.privateKey).toBe(a.privateKey);
  });

  it('envia notificação para inscritos e remove endpoints expirados (410)', async () => {
    await writeFile(
      join(dir, '.push-subscriptions.json'),
      JSON.stringify([
        {
          endpoint: 'https://push.example/ok',
          keys: { p256dh: 'k1', auth: 'a1' },
          usuario: 'dono',
          criadoEm: '2026-01-01T00:00:00Z',
        },
        {
          endpoint: 'https://push.example/gone',
          keys: { p256dh: 'k2', auth: 'a2' },
          usuario: 'dono',
          criadoEm: '2026-01-01T00:00:00Z',
        },
      ]),
    );
    const enviar = vi.fn(async (sub: { endpoint: string }) => {
      if (sub.endpoint.endsWith('/gone')) {
        const err = new Error('Gone') as Error & { statusCode?: number };
        err.statusCode = 410;
        throw err;
      }
      return {} as never;
    });

    await dispararWebPushCollector(
      dir,
      { slug: 'dm-5511', titulo: 'Maria', texto: 'Olá!' },
      enviar as never,
    );
    expect(enviar).toHaveBeenCalledTimes(2);

    const restantes = JSON.parse(
      await readFile(join(dir, '.push-subscriptions.json'), 'utf8'),
    ) as Array<{ endpoint: string }>;
    expect(restantes.map((s) => s.endpoint)).toEqual(['https://push.example/ok']);
  });

  it('não envia push para chat silenciado no .triage.json', async () => {
    await writeFile(
      join(dir, '.push-subscriptions.json'),
      JSON.stringify([
        {
          endpoint: 'https://push.example/ok',
          keys: { p256dh: 'k1', auth: 'a1' },
          usuario: 'dono',
          criadoEm: '2026-01-01T00:00:00Z',
        },
      ]),
    );
    await writeFile(join(dir, '.triage.json'), JSON.stringify({ muted: { 'dm-5511': true } }));
    const enviar = vi.fn();
    await dispararWebPushCollector(
      dir,
      { slug: 'dm-5511', titulo: 'Maria', texto: 'Olá!' },
      enviar as never,
    );
    expect(enviar).not.toHaveBeenCalled();
  });
});
