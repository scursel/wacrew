import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const TOKEN = 'test-control-token';
const JID = '120363000000000001@g.us';
let GET: (
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
) => Promise<Response>;

beforeAll(async () => {
  vi.stubEnv('CONTROL_TOKEN', TOKEN);
  vi.resetModules();
  ({ GET } = await import('@/app/api/control/[...path]/route'));
});

afterAll(() => {
  vi.unstubAllEnvs();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function request(query: string) {
  return GET(
    new Request(`http://localhost/api/control/entregas${query}`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
    { params: Promise.resolve({ path: ['entregas'] }) },
  );
}

describe('proxy /api/control', () => {
  it('encaminha a query string ao coletor', async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await request(`?jid=${encodeURIComponent(JID)}`);

    expect(res.status).toBe(200);
    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).toBe(`http://127.0.0.1:4310/entregas?jid=${encodeURIComponent(JID)}`);
  });

  it('responde 502 com JSON quando o coletor está fora do ar', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );

    const res = await request('');

    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'collector unreachable' });
  });
});
