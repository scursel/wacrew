import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// DATA_DIR é resolvido no import de ./paths: o diretório temporário vem antes de tudo.
const dir = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'wac-login-codigo-'));
  process.env.WAC_DATA_DIR = d;
  process.env.PANEL_USER = 'dono-teste';
  process.env.PANEL_PASS = 'senha-do-dono-teste';
  process.env.PANEL_OWNER_EMAILS = 'dono@exemplo.test';
  process.env.RESEND_API_KEY = 're_teste';
  process.env.RESEND_FROM = 'painel@exemplo.test';
  delete process.env.PANEL_SESSION_SECRET;
  return d;
});

vi.mock('./codigo-email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./codigo-email')>()),
  enviarPeloResend: vi.fn(async () => true),
}));
vi.mock('../../app/api/login/sessao', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/api/login/sessao')>()),
  pausa: vi.fn(async () => {}),
}));

import { POST } from '../../app/api/login/codigo/route';
import { POST as VERIFICAR } from '../../app/api/login/codigo/verificar/route';
import { MAX_ENVIOS, enviarPeloResend } from './codigo-email';
import { LIMITE_CODIGO } from './limite-login';

const DONO = 'dono@exemplo.test';

function pedido(email: string, ip: string) {
  return new Request('http://localhost/api/login/codigo', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ email }),
  });
}
function verificar(codigo: string, ip = '192.0.2.200') {
  return new Request('http://localhost/api/login/codigo/verificar', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ email: DONO, codigo }),
  });
}
/** Códigos mandados até agora, na ordem (o e-mail é simulado; o código está no texto). */
const codigosEnviados = () => vi.mocked(enviarPeloResend).mock.calls.map((c) => c[0].subject.slice(0, 6));

beforeEach(async () => {
  vi.clearAllMocks();
  await rm(join(dir, '.login-limites.json'), { force: true });
  await rm(join(dir, '.login-codigos.json'), { force: true });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('POST /api/login/codigo: limite por IP e global antes do ramo do dono', () => {
  it(`rajada de um IP com e-mails de terceiros para em ${LIMITE_CODIGO.porIp} e leva 429 com Retry-After`, async () => {
    const ip = '203.0.113.10';
    for (let i = 0; i < LIMITE_CODIGO.porIp; i++) {
      expect((await POST(pedido(`alguem${i}@exemplo.test`, ip))).status).toBe(200);
    }
    const r = await POST(pedido('outro@exemplo.test', ip));
    expect(r.status).toBe(429);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await r.json()).error).toMatch(/muitos pedidos/);
    // Do mesmo IP, nem o e-mail do dono passa: o limite vem antes de saber quem é.
    const dono = await POST(pedido(DONO, ip));
    expect(dono.status).toBe(429);
    expect(enviarPeloResend).not.toHaveBeenCalled();
  });

  it('a resposta do limite é a mesma para e-mail do dono e de terceiro (não revela quem tem acesso)', async () => {
    const ipA = '203.0.113.11';
    const ipB = '203.0.113.12';
    for (let i = 0; i < LIMITE_CODIGO.porIp; i++) {
      await POST(pedido(`x${i}@exemplo.test`, ipA));
      await POST(pedido(`y${i}@exemplo.test`, ipB));
    }
    const a = await POST(pedido(DONO, ipA));
    const b = await POST(pedido('terceiro@exemplo.test', ipB));
    expect([a.status, await a.json()]).toEqual([b.status, await b.json()]);
  });

  it(`teto global: ${LIMITE_CODIGO.global} pedidos de IPs variados fecham a porta para todos`, async () => {
    for (let i = 0; i < LIMITE_CODIGO.global; i++) {
      expect((await POST(pedido(`terceiro${i}@exemplo.test`, `198.51.100.${i}`))).status).toBe(200);
    }
    const r = await POST(pedido(DONO, '192.0.2.1'));
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).not.toBeNull();
    expect(enviarPeloResend).not.toHaveBeenCalled();
  });

  it('rajada de terceiros não consome a cota de envio do dono', async () => {
    for (let i = 0; i < LIMITE_CODIGO.porIp; i++) await POST(pedido(`terceiro${i}@exemplo.test`, '203.0.113.20'));
    expect((await POST(pedido(DONO, '203.0.113.21'))).status).toBe(200);
    expect(enviarPeloResend).toHaveBeenCalledTimes(1);
  });

  it(`esgotamento da cota do dono: ${MAX_ENVIOS} envios e o seguinte é 429`, async () => {
    const ip = '203.0.113.30';
    for (let i = 0; i < MAX_ENVIOS; i++) expect((await POST(pedido(DONO, ip))).status).toBe(200);
    const r = await POST(pedido(DONO, ip));
    expect(r.status).toBe(429);
    expect((await r.json()).error).toMatch(/muitos códigos/);
    expect(enviarPeloResend).toHaveBeenCalledTimes(MAX_ENVIOS);
  });

  it('código novo não invalida o anterior: qualquer um dos dois entra, uma vez só', async () => {
    expect((await POST(pedido(DONO, '203.0.113.40'))).status).toBe(200);
    expect((await POST(pedido(DONO, '203.0.113.40'))).status).toBe(200);
    const [primeiro, segundo] = codigosEnviados();
    expect(primeiro).toMatch(/^\d{6}$/);
    expect(segundo).toMatch(/^\d{6}$/);
    // O primeiro, que já estava no e-mail quando o segundo foi pedido, ainda vale.
    expect((await VERIFICAR(verificar(primeiro!))).status).toBe(200);
    // Entrou: os dois foram gastos juntos.
    expect((await VERIFICAR(verificar(segundo!))).status).toBe(401);
  });
});
