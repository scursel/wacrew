import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Rotas críticas de envio e cancelamento: contrato HTTP contra o control server mockado.
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => undefined })) }));

const fetchMock = vi.fn();
vi.spyOn(globalThis, 'fetch').mockImplementation(fetchMock as never);

const { POST: ENVIAR } = await import('../app/api/send/route');
const { POST: CANCELAR } = await import('../app/api/cancelar-envio/route');

let tmp = '';

const post = (caminho: string, body: unknown, init: RequestInit = {}) =>
  new Request(`https://painel.exemplo${caminho}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    ...init,
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-envio-rota-'));
  await mkdir(join(tmp, '.equipe'), { recursive: true });
  await writeFile(join(tmp, '.equipe', 'usuarios.json'), JSON.stringify([]));
  process.env.WAC_DATA_DIR = tmp;
  delete process.env.PANEL_USER;
  delete process.env.PANEL_PASS;
  delete process.env.CONTROL_TOKEN;
});

afterAll(async () => {
  vi.restoreAllMocks();
  await rm(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  fetchMock.mockReset();
});

describe('POST /api/send', () => {
  it('JSON inválido ou sem jid/text → 400 sem chamar o coletor', async () => {
    for (const [body, erro] of [
      ['{quebrado', 'JSON inválido'],
      [{ text: 'oi' }, 'jid e text'],
      [{ jid: '1@g.us' }, 'jid e text'],
    ] as const) {
      const res = await ENVIAR(post('/api/send', body));
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: string }).error).toContain(erro);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('encaminha texto/opções ao control server da linha e responde 202 com ticket', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ticket: 't1' }), { status: 202 }),
    );
    const res = await ENVIAR(
      post('/api/send', {
        jid: '120363@g.us',
        text: 'oi',
        mentions: ['5511@s.whatsapp.net'],
        aguardar: true,
        urgencia: 'calma',
      }),
    );
    expect(res.status).toBe(202);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ticket).toBe('t1');
    expect(json.linha).toBe('principal');
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/send$/);
    const enviado = JSON.parse(String((init as RequestInit).body)) as Record<string, unknown>;
    expect(enviado).toMatchObject({
      jid: '120363@g.us',
      text: 'oi',
      mentions: ['5511@s.whatsapp.net'],
      aguardar: true,
      urgencia: 'calma',
    });
  });

  it('falha do coletor propaga status e erro (ou 502 se Coletor offline)', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: false, error: 'anti-flood', anti_flood: { espera: 3 } }), { status: 429 }),
    );
    const r1 = await ENVIAR(post('/api/send', { jid: '1@g.us', text: 'oi' }));
    expect(r1.status).toBe(429);
    expect(await r1.json()).toEqual({ error: 'anti-flood', anti_flood: { espera: 3 } });

    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }));
    const r2 = await ENVIAR(post('/api/send', { jid: '1@g.us', text: 'oi' }));
    expect(r2.status).toBe(502);
    expect((await r2.json()).error).toContain('não saiu');

    // Caiu no meio: pode ter saído, então não afirma que não saiu.
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }));
    const r3 = await ENVIAR(post('/api/send', { jid: '1@g.us', text: 'oi' }));
    expect((await r3.json()).error).toContain('Confira a conversa');
  });

  it('sanitiza campos ausentes e nunca envia undefined', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ ok: true }), { status: 200 }));
    await ENVIAR(post('/api/send', { jid: '1@g.us', baloes: ['a', ' ', 'b'] }));
    const enviado = JSON.parse(String((fetchMock.mock.calls[0]![1] as RequestInit).body)) as Record<string, unknown>;
    expect(enviado.text).toBe('a\n\nb');
    expect(enviado.baloes).toEqual(['a', 'b']);
    expect(enviado.mention).toBeUndefined();
    expect(enviado.citar).toBeUndefined();
  });
});

describe('POST /api/cancelar-envio', () => {
  it('exige jid ou ticket e JSON válido', async () => {
    expect((await CANCELAR(post('/api/cancelar-envio', '{x'))).status).toBe(400);
    expect((await CANCELAR(post('/api/cancelar-envio', {}))).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('repassa jid/ticket e devolve contrato só com campos presentes', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ ok: true, cancelado: true, ticket: 't9', enviados: 2 }), { status: 200 }),
    );
    const res = await CANCELAR(post('/api/cancelar-envio', { ticket: 't9' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, cancelado: true, ticket: 't9', enviados: 2 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/\/cancelar-envio$/);
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ jid: undefined, ticket: 't9' });
  });

  it('coletor offline → 502 e erro do coletor propaga status', async () => {
    fetchMock.mockRejectedValueOnce(new Error('down'));
    expect((await CANCELAR(post('/api/cancelar-envio', { jid: '1@g.us' }))).status).toBe(502);

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, error: 'nada a cancelar' }), { status: 404 }));
    const res = await CANCELAR(post('/api/cancelar-envio', { jid: '1@g.us' }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'nada a cancelar' });
  });
});
