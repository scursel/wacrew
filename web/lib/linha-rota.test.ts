import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Roteamento multi-linha (fatia 3): o envio de uma conversa `oficina--...`
// bate SÓ na porta da Oficina; a principal continua na porta legada; jid
// divergente da conversa é recusado sem chamar o coletor.
let tmp: string;
let POST: typeof import('../app/api/send/route').POST;
let chamadas: Array<{ url: string; body: Record<string, unknown> }>;

const pedido = (body: unknown) =>
  new Request('http://localhost/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-linha-rota-'));
  const data = join(tmp, 'data');
  await mkdir(join(data, 'linhas', 'oficina', 'dm-5511999999999'), { recursive: true });
  await writeFile(join(data, 'linhas', 'oficina', 'dm-5511999999999', 'messages.jsonl'),
    `${JSON.stringify({ id: 'o1', timestamp: '2026-10-08T12:00:00Z', type: 'text', text: 'oi', groupJid: '5511999999999@s.whatsapp.net', sender: '5511999999999@s.whatsapp.net', fromMe: false })}\n`);
  await writeFile(join(data, 'linhas', 'oficina', '.contacts.json'), JSON.stringify({
    contacts: { '5511999999999': { phone: '5511999999999', name: 'Cliente' } },
  }));
  await writeFile(join(data, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1111', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '2222', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  }));
  process.env.WAC_DATA_DIR = data;
  chamadas = [];
  vi.stubGlobal('fetch', vi.fn(async (url: unknown, init?: { body?: string }) => {
    chamadas.push({ url: String(url), body: JSON.parse(init?.body ?? '{}') as Record<string, unknown> });
    return new Response(JSON.stringify({ ok: true, ticket: 't1', cancelado: false }), {
      status: 202,
      headers: { 'content-type': 'application/json' },
    });
  }));
  ({ POST } = await import('../app/api/send/route'));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(tmp, { recursive: true, force: true });
});

describe('POST /api/send multi-linha', () => {
  it('conversa oficina--... envia só pela porta da Oficina, com o slug puro ao coletor', async () => {
    chamadas = [];
    const res = await POST(pedido({
      jid: '5511999999999@s.whatsapp.net',
      text: 'olá',
      slug: 'oficina--dm-5511999999999',
      humano: true,
    }));
    expect(res.status).toBe(202);
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].url).toBe('http://127.0.0.1:4311/send');
    expect(chamadas[0].body.slug).toBe('dm-5511999999999');
    expect(await res.json()).toMatchObject({ ok: true, linha: 'oficina' });
  });

  it('conversa da padrão (slug legado) continua na porta de hoje', async () => {
    chamadas = [];
    const res = await POST(pedido({
      jid: '5511999999999@s.whatsapp.net',
      text: 'olá',
      slug: 'dm-5511999999999',
      humano: true,
    }));
    expect(res.status).toBe(202);
    expect(chamadas[0].url).toBe('http://127.0.0.1:4310/send');
    expect(chamadas[0].body.slug).toBe('dm-5511999999999');
  });

  it('jid divergente da conversa é recusado sem chamar coletor nenhum', async () => {
    chamadas = [];
    const res = await POST(pedido({
      jid: '5511000000000@s.whatsapp.net',
      text: 'olá',
      slug: 'oficina--dm-5511999999999',
      humano: true,
    }));
    expect(res.status).toBe(409);
    expect(chamadas).toHaveLength(0);
  });
});
