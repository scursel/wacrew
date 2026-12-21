import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenGuardado } from './token-store';

let guardado: TokenGuardado | null;

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('GOOGLE_CLIENT_ID', 'cid');
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'cs');
  guardado = { refresh_token: 'rt', access_token: 'at', expira_em: 0, email: null, escopos: [] };
  vi.doMock('./token-store', () => ({
    lerToken: vi.fn(async () => guardado),
    gravarToken: vi.fn(async (t: TokenGuardado) => {
      guardado = t;
    }),
    apagarToken: vi.fn(async () => {
      guardado = null;
    }),
  }));
});

afterEach(() => {
  vi.doUnmock('./token-store');
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('desconectar durante renovação em voo', () => {
  it('token renovado não é regravado depois da desconexão', async () => {
    let soltaRevogacao!: () => void;
    const revogacaoPresa = new Promise<void>((r) => {
      soltaRevogacao = r;
    });
    let soltaRenovacao!: () => void;
    const renovacaoPresa = new Promise<void>((r) => {
      soltaRenovacao = r;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (entrada: RequestInfo | URL) => {
        const host = new URL(String(entrada)).hostname;
        if (host === 'oauth2.googleapis.com') {
          await renovacaoPresa;
          return Response.json({ access_token: 'novo', expires_in: 3600 });
        }
        if (host.endsWith('googleapis.com')) {
          await revogacaoPresa;
        }
        return new Response('{}');
      }),
    );
    const { listarAgendas, invalidarSessao } = await import('./calendario');
    const renovacao = listarAgendas().catch((e) => e);
    await new Promise((r) => setTimeout(r, 0));
    invalidarSessao();
    guardado = null;
    soltaRenovacao();
    soltaRevogacao();
    const r = await renovacao;
    expect(r).toMatchObject({ codigo: 'desconectado' });
    expect(guardado).toBeNull();
  });
});
