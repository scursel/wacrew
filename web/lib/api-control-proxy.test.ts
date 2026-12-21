import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const TOKEN = 'test-control-token';
const JID = '120363000000000001@g.us';
let GET: (
  req: Request,
  ctx: { params: Promise<{ path: string[] }> },
) => Promise<Response>;
let POST: typeof GET;

beforeAll(async () => {
  vi.stubEnv('CONTROL_TOKEN', TOKEN);
  vi.resetModules();
  ({ GET, POST } = await import('@/app/api/control/[...path]/route'));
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

  it('corpo acima de 1 MB responde 413 sem chamar o coletor', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const res = await POST(
      new Request('http://localhost/api/control/send', {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json', 'content-length': '2000000' },
        body: '{}',
      }),
      { params: Promise.resolve({ path: ['send'] }) },
    );
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('aguardar=true usa timeout longo (não corta em 15 s) e repassa o Authorization', async () => {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout');

    const res = await POST(
      new Request('http://localhost/api/control/send', {
        method: 'POST',
        headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ jid: JID, text: 'oi', aguardar: true }),
      }),
      { params: Promise.resolve({ path: ['send'] }) },
    );
    expect(res.status).toBe(200);
    const ms = timeoutSpy.mock.calls.at(-1)?.[0] ?? 0;
    expect(ms).toBeGreaterThan(60_000);
    const init = fetchMock.mock.calls[0]?.[1];
    expect((init?.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
    timeoutSpy.mockRestore();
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
