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

  it('arquivo VAPID corrompido NÃO é sobrescrito nem regenera as chaves', async () => {
    const arquivo = join(dir, '.vapid-keys.json');
    await writeFile(arquivo, '{isto não é json', 'utf8');
    await expect(obterChavesVapid(dir)).rejects.toThrow();
    expect(await readFile(arquivo, 'utf8')).toBe('{isto não é json');
  });

  it('arquivo VAPID com JSON válido mas sem chaves também não regenera', async () => {
    const arquivo = join(dir, '.vapid-keys.json');
    await writeFile(arquivo, JSON.stringify({ subject: 'mailto:x@y' }), 'utf8');
    await expect(obterChavesVapid(dir)).rejects.toThrow();
    expect(JSON.parse(await readFile(arquivo, 'utf8'))).toEqual({ subject: 'mailto:x@y' });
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

  it('multi-linha: muted da chave composta silencia só aquela linha, e o payload aponta pra /g/<linha>--<slug>', async () => {
    const subsFile = join(dir, 'painel-subs.json');
    const triageFile = join(dir, 'triage-global.json');
    await writeFile(
      subsFile,
      JSON.stringify([
        {
          endpoint: 'https://push.example/ok',
          keys: { p256dh: 'k1', auth: 'a1' },
          usuario: 'dono',
          criadoEm: '2026-01-01T00:00:00Z',
        },
      ]),
    );
    // A principal silenciou dm-5511 (slug puro); a Oficina silenciou a DE DM-5511 dela (composta).
    await writeFile(
      triageFile,
      JSON.stringify({ muted: { 'dm-5511': true, 'oficina--dm-9999': true } }),
    );
    const enviar = vi.fn(async () => ({}) as never);

    // Oficina, conversa NÃO silenciada: envia, com URL/tag da chave composta.
    await dispararWebPushCollector(
      dir,
      { slug: 'dm-5511', titulo: 'Maria', texto: 'Olá!' },
      enviar as never,
      { linhaId: 'oficina', triageFile, subsFile },
    );
    expect(enviar).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(enviar.mock.calls[0]?.[1] as string) as { url: string; tag: string };
    expect(payload.url).toBe('/g/oficina--dm-5511');
    expect(payload.tag).toBe('wac-oficina--dm-5511');

    // Oficina silenciou dm-9999 pela chave composta: não envia.
    enviar.mockClear();
    await dispararWebPushCollector(
      dir,
      { slug: 'dm-9999', titulo: 'João', texto: 'Oi' },
      enviar as never,
      { linhaId: 'oficina', triageFile, subsFile },
    );
    expect(enviar).not.toHaveBeenCalled();

    // Principal continua pelo slug puro legado: dm-5511 silenciada, dm-9999 envia com URL legada.
    enviar.mockClear();
    await dispararWebPushCollector(
      dir,
      { slug: 'dm-9999', titulo: 'João', texto: 'Oi' },
      enviar as never,
      { linhaId: 'principal', triageFile, subsFile },
    );
    expect(enviar).toHaveBeenCalledTimes(1);
    const payloadPrincipal = JSON.parse(enviar.mock.calls[0]?.[1] as string) as { url: string };
    expect(payloadPrincipal.url).toBe('/g/dm-9999');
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
