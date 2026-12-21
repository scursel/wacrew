import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// O 9router é simulado: a rota só deve chamá-lo com a chave do mesmo servidor.
const listar = vi.hoisted(() => vi.fn(async (_o: { baseUrl: string; chave: string }) => ({ combos: [], fala: [] })));
vi.mock('./provedor', () => ({
  listarModelos9router: listar,
  invalidarCacheModelos9router: () => {},
}));

let tmp: string;
let rota: typeof import('../../app/api/config/modelos/route');
let cfg: typeof import('./config');

const CHAVE_ANTIGA = 'chave-antiga-secreta-1111';

const post = (body: unknown) =>
  rota.POST(new Request('http://localhost/api/config/modelos', { method: 'POST', body: JSON.stringify(body) }));
const get = () => rota.GET(new Request('http://localhost/api/config/modelos'));

beforeEach(async () => {
  vi.resetModules();
  listar.mockClear();
  tmp = await mkdtemp(join(tmpdir(), 'modelos-rota-'));
  process.env.WAC_DATA_DIR = tmp;
  cfg = await import('./config');
  rota = await import('../../app/api/config/modelos/route');
  await cfg.salvarConfigIA({ baseUrl: 'http://9r.test/v1', chave: CHAVE_ANTIGA });
});
afterEach(async () => {
  delete process.env.WAC_DATA_DIR;
  await rm(tmp, { recursive: true, force: true });
});

describe('POST /api/config/modelos: chave do 9router ao trocar a URL', () => {
  it('servidor novo sem chave nova: 409 pedindo a chave, nada gravado, a chave antiga não vai ao host novo', async () => {
    const res = await post({ baseUrl: 'https://outro-host.test/v1' });

    expect(res.status).toBe(409);
    const corpo = (await res.json()) as { error?: string; exigeChave?: boolean };
    expect(corpo.error).toMatch(/chave/i);
    expect(corpo.exigeChave).toBe(true);
    expect(JSON.stringify(corpo)).not.toContain(CHAVE_ANTIGA);
    expect(await cfg.lerConfigIA()).toMatchObject({ baseUrl: 'http://9r.test/v1', chave: CHAVE_ANTIGA });

    await get();
    for (const [o] of listar.mock.calls) {
      if (o.chave === CHAVE_ANTIGA) expect(o.baseUrl).toBe('http://9r.test/v1');
    }
  });

  it('servidor novo com chave nova: grava as duas e lista no host novo com a chave nova', async () => {
    const res = await post({ baseUrl: 'https://outro-host.test/v1', chave: 'chave-nova-2222' });

    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { baseUrl: string; temChave: boolean; chaveFinal: string };
    expect(corpo).toMatchObject({ baseUrl: 'https://outro-host.test/v1', temChave: true, chaveFinal: '2222' });
    expect(JSON.stringify(corpo)).not.toContain('chave-nova-2222');

    await get();
    expect(listar).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'https://outro-host.test/v1', chave: 'chave-nova-2222' }));
    expect(listar).not.toHaveBeenCalledWith(expect.objectContaining({ chave: CHAVE_ANTIGA }));
  });

  it('servidor novo com chave "" (apagar) é aceito e fica sem chave', async () => {
    const res = await post({ baseUrl: 'https://outro-host.test/v1', chave: '' });
    expect(res.status).toBe(200);
    expect(await cfg.lerConfigIA()).toMatchObject({ baseUrl: 'https://outro-host.test/v1', chave: '' });
  });

  it('mesmo servidor, outro caminho, sem chave: salva e mantém a chave', async () => {
    const res = await post({ baseUrl: 'http://9r.test/api/v2' });

    expect(res.status).toBe(200);
    expect(await cfg.lerConfigIA()).toMatchObject({ baseUrl: 'http://9r.test/api/v2', chave: CHAVE_ANTIGA });
  });

  it('sem chave salva, trocar de servidor não pede chave (não há o que vazar)', async () => {
    await cfg.salvarConfigIA({ chave: '' });
    const res = await post({ baseUrl: 'https://outro-host.test/v1' });
    expect(res.status).toBe(200);
  });

  it('as proteções de URL continuam: metadata e porta 4310 são 400', async () => {
    expect((await post({ baseUrl: 'http://169.254.169.254/v1', chave: 'x' })).status).toBe(400);
    expect((await post({ baseUrl: 'http://127.0.0.1:4310/v1', chave: 'x' })).status).toBe(400);
  });
});
