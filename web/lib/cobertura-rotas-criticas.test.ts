import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Contrato HTTP das rotas críticas restantes: webhooks, equipe, events,
// OAuth do Google e v1 sem token. Sem rede real, dados em mkdtemp.
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));

let tmp = '';
const fetchMock = vi.fn();
vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never);

const req = (caminho: string, init: RequestInit = {}) =>
  new Request(`https://painel.exemplo${caminho}`, {
    ...init,
    headers: { host: 'painel.exemplo', 'x-forwarded-proto': 'https', ...(init.headers ?? {}) },
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-rotas-criticas-'));
  await mkdir(join(tmp, '.equipe'), { recursive: true });
  await writeFile(join(tmp, '.equipe', 'usuarios.json'), JSON.stringify([]));
  process.env.WAC_DATA_DIR = tmp;
  process.env.WAC_WEBHOOKS_FILE = join(tmp, '.webhooks.json');
  delete process.env.PANEL_USER;
  delete process.env.PANEL_PASS;
  delete process.env.GOOGLE_CLIENT_ID;
  delete process.env.GOOGLE_CLIENT_SECRET;
});

afterAll(async () => {
  vi.restoreAllMocks();
  delete process.env.WAC_WEBHOOKS_FILE;
  await rm(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  fetchMock.mockReset();
});

describe('rotas /api/webhooks', () => {
  it('cria, lista sem vazar secret e remove', async () => {
    const webhooks = await import('../app/api/webhooks/route');
    const criar = await webhooks.POST(
      req('/api/webhooks', {
        method: 'POST',
        body: JSON.stringify({ nome: 'n8n', url: 'https://n8n.exemplo.com/hook', eventos: ['message.sent'] }),
      }),
    );
    expect(criar.status).toBe(200);
    const criado = (await criar.json()) as { ok: boolean; secretGerado: string; webhook: Record<string, unknown> };
    expect(criado.ok).toBe(true);
    expect(criado.secretGerado).toBeTruthy();
    expect(criado.webhook.secret).toBeUndefined();
    expect(String(criado.webhook.secretPreview)).toContain('…');

    const lista = await webhooks.GET();
    const corpo = (await lista.json()) as { webhooks: Array<Record<string, unknown>> };
    expect(corpo.webhooks).toHaveLength(1);
    expect(corpo.webhooks[0]!.secret).toBeUndefined();

    const del = await webhooks.DELETE(
      req(`/api/webhooks?id=${encodeURIComponent(String(criado.webhook.id))}`, { method: 'DELETE' }),
    );
    expect(await del.json()).toEqual({ ok: true });
    expect(((await (await webhooks.GET()).json()) as { webhooks: unknown[] }).webhooks).toHaveLength(0);
  });

  it('valida JSON, campos obrigatórios, eventos e id no DELETE', async () => {
    const { POST, DELETE } = await import('../app/api/webhooks/route');
    expect((await POST(req('/api/webhooks', { method: 'POST', body: '{x' }))).status).toBe(400);
    expect((await POST(req('/api/webhooks', { method: 'POST', body: JSON.stringify({ nome: 'a' }) }))).status).toBe(400);
    expect(
      (
        await POST(
          req('/api/webhooks', {
            method: 'POST',
            body: JSON.stringify({ nome: 'a', url: 'https://x.exemplo.com/h', eventos: ['evento.invalido'] }),
          }),
        )
      ).status,
    ).toBe(400);
    expect((await DELETE(req('/api/webhooks', { method: 'DELETE' }))).status).toBe(400);
  });
});

describe('rotas /api/equipe', () => {
  it('GET devolve o contrato de contas/chats sem senha e POST inválido é 400', async () => {
    const { GET, POST } = await import('../app/api/equipe/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.souDono).toBe(true);
    expect(Array.isArray(json.usuarios)).toBe(true);
    expect(Array.isArray(json.departamentos)).toBe(true);
    expect(Array.isArray(json.chats)).toBe(true);
    expect(JSON.stringify(json.usuarios)).not.toContain('senha');

    expect((await POST(req('/api/equipe', { method: 'POST', body: '{x' }))).status).toBe(400);
    const invalido = await POST(req('/api/equipe', { method: 'POST', body: JSON.stringify({ acao: 'nao-existe' }) }));
    expect(invalido.status).toBe(400);
  });
});

describe('GET /api/events', () => {
  it('exige slug/alertar/todos', async () => {
    const { GET } = await import('../app/api/events/route');
    const sem = await GET(req('/api/events'));
    expect(sem.status).toBe(400);
    expect(await sem.json()).toEqual({ error: 'slug (ou alertar=1 / todos=1) obrigatório' });
  });
});

describe('OAuth Google', () => {
  it('conectar sem credenciais redireciona para /agenda?erro=nao_configurado', async () => {
    const { GET } = await import('../app/api/google/conectar/route');
    const res = await GET(req('/api/google/conectar'));
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://painel.exemplo/agenda?erro=nao_configurado');
  });

  it('conectar com credenciais redireciona ao Google e grava state em cookie httpOnly', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cliente.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'segredo';
    try {
      const { GET } = await import('../app/api/google/conectar/route');
      const res = await GET(req('/api/google/conectar'));
      expect(res.status).toBe(307);
      const loc = new URL(res.headers.get('location')!);
      expect(loc.origin + loc.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(loc.searchParams.get('client_id')).toBe('cliente.apps.googleusercontent.com');
      expect(loc.searchParams.get('redirect_uri')).toBe('https://painel.exemplo/api/google/callback');
      const state = loc.searchParams.get('state')!;
      const cookie = res.headers.get('set-cookie') ?? '';
      expect(cookie).toContain('wac_google_state=');
      expect(cookie).toContain('HttpOnly');
      expect(cookie).toContain('Path=/api/google');
      expect(decodeURIComponent(cookie.split(';')[0]!.split('=')[1]!)).toContain(state.split('.')[0]!);
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  it('callback: state/código inválidos ou ausentes redirecionam com erro=conexao', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cliente.apps.googleusercontent.com';
    process.env.GOOGLE_CLIENT_SECRET = 'segredo';
    try {
      const { GET } = await import('../app/api/google/callback/route');
      const res = await GET(req('/api/google/callback?code=abc&state=forjado.1.2', { headers: { cookie: 'wac_google_state=outro' } }));
      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toBe('https://painel.exemplo/agenda?erro=conexao');
      expect(res.headers.get('set-cookie')).toContain('wac_google_state=');
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      delete process.env.GOOGLE_CLIENT_ID;
      delete process.env.GOOGLE_CLIENT_SECRET;
    }
  });

  it('desconectar sem token salvo responde ok', async () => {
    const { POST } = await import('../app/api/google/desconectar/route');
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});

describe('API v1 — autenticação', () => {
  it('sem Bearer devolve 401 unauthorized no envelope', async () => {
    const lista = await import('../app/api/v1/chats/route');
    const chat = await import('../app/api/v1/chats/[slug]/route');
    for (const [handler, url] of [
      [lista.GET, 'https://painel.exemplo/api/v1/chats'],
      [chat.GET, 'https://painel.exemplo/api/v1/chats/grupo-x'],
    ] as const) {
      const res = await (handler as (r: Request) => Promise<Response>)(new Request(url));
      expect(res.status).toBe(401);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('unauthorized');
    }
  });
});
