import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// DATA_DIR é resolvido no import de ./paths: o diretório temporário vem antes de tudo.
const dir = await vi.hoisted(async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'wac-login-senha-'));
  process.env.WAC_DATA_DIR = d;
  process.env.PANEL_USER = 'dono-teste';
  process.env.PANEL_PASS = 'senha-do-dono-teste';
  delete process.env.PANEL_SESSION_SECRET;
  return d;
});

vi.mock('./usuarios', () => ({
  acharUsuario: vi.fn(async () => null),
  alterarUsuarios: vi.fn(async () => {}),
}));
vi.mock('./senha', () => ({
  hashSenha: vi.fn(async () => 'hash-falso'),
  verificarSenha: vi.fn(async (pass: string, guardada: string) => guardada === 'hash-da-ana' && pass === 'certa-da-ana'),
}));
vi.mock('../../app/api/login/sessao', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../app/api/login/sessao')>()),
  pausa: vi.fn(async () => {}),
}));

import { POST } from '../../app/api/login/route';
import { pausa } from '../../app/api/login/sessao';
import { LIMITE_SENHA } from './limite-login';
import { verificarSenha } from './senha';
import { acharUsuario } from './usuarios';

const ANA = { login: 'ana', senha: 'hash-da-ana', ativo: true, versao: 1 };

let ipSeq = 0;
/** Cada teste num IP próprio, para os contadores não vazarem de um teste para outro. */
const novoIp = () => `203.0.113.${++ipSeq}`;

function pedido(body: unknown, ip: string) {
  return new Request('http://localhost/api/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(acharUsuario).mockImplementation(async (l: string) => (l === 'ana' ? (ANA as never) : null));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('POST /api/login: limite de tentativas por senha', () => {
  it(`sequencial: depois de ${LIMITE_SENHA.porLoginIp} erros responde 429 com Retry-After`, async () => {
    const ip = novoIp();
    for (let i = 0; i < LIMITE_SENHA.porLoginIp; i++) {
      const r = await POST(pedido({ user: 'ana', pass: `errada-${i}` }, ip));
      expect(r.status).toBe(401);
    }
    const r = await POST(pedido({ user: 'ana', pass: 'certa-da-ana' }, ip));
    expect(r.status).toBe(429);
    const retry = Number(r.headers.get('retry-after'));
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(LIMITE_SENHA.janelaMs / 1000);
    expect(await r.json()).toMatchObject({ ok: false });
    // Bloqueado nem chega a conferir a senha (nem a certa).
    expect(verificarSenha).toHaveBeenCalledTimes(LIMITE_SENHA.porLoginIp);
  });

  it('paralelo: uma rajada simultânea só confere o teto de senhas e o resto leva 429', async () => {
    const ip = novoIp();
    const n = LIMITE_SENHA.porLoginIp * 4;
    const respostas = await Promise.all(Array.from({ length: n }, (_, i) => POST(pedido({ user: 'ana', pass: `chute-${i}` }, ip))));
    const status = respostas.map((r) => r.status);
    expect(status.filter((s) => s === 401)).toHaveLength(LIMITE_SENHA.porLoginIp);
    expect(status.filter((s) => s === 429)).toHaveLength(n - LIMITE_SENHA.porLoginIp);
    expect(verificarSenha).toHaveBeenCalledTimes(LIMITE_SENHA.porLoginIp);
  });

  it('acerto zera o contador do login', async () => {
    const ip = novoIp();
    for (let i = 0; i < LIMITE_SENHA.porLoginIp - 1; i++) {
      expect((await POST(pedido({ user: 'ana', pass: 'errada' }, ip))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'ana', pass: 'certa-da-ana' }, ip))).status).toBe(200);
    // Contador zerado: cabe de novo o teto inteiro de erros.
    for (let i = 0; i < LIMITE_SENHA.porLoginIp; i++) {
      expect((await POST(pedido({ user: 'ana', pass: 'errada' }, ip))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'ana', pass: 'errada' }, ip))).status).toBe(429);
  });

  it('dono também é limitado e o acerto dele zera o contador', async () => {
    const ip = novoIp();
    for (let i = 0; i < LIMITE_SENHA.porLoginIp - 1; i++) {
      expect((await POST(pedido({ user: 'dono-teste', pass: 'errada' }, ip))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'dono-teste', pass: 'senha-do-dono-teste' }, ip))).status).toBe(200);
    for (let i = 0; i < LIMITE_SENHA.porLoginIp; i++) {
      expect((await POST(pedido({ user: 'dono-teste', pass: 'errada' }, ip))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'dono-teste', pass: 'senha-do-dono-teste' }, ip))).status).toBe(429);
  });

  it('usuário desconhecido: mesma resposta, mesmo atraso e mesmo bloqueio que um que existe', async () => {
    const ipA = novoIp();
    const ipB = novoIp();
    const corpos = async (user: string, ip: string) => {
      const out: { status: number; body: unknown; retry: string | null }[] = [];
      for (let i = 0; i <= LIMITE_SENHA.porLoginIp; i++) {
        const r = await POST(pedido({ user, pass: 'errada' }, ip));
        out.push({ status: r.status, body: await r.json(), retry: r.headers.get('retry-after') });
      }
      return out;
    };
    const existe = await corpos('ana', ipA);
    const naoExiste = await corpos('fulano-inexistente', ipB);
    expect(naoExiste.map((x) => [x.status, x.body])).toEqual(existe.map((x) => [x.status, x.body]));
    expect(naoExiste.at(-1)!.retry).not.toBeNull();
    // Desconhecido também gasta um scrypt (hash falso) a cada falha que chega a ser conferida.
    expect(verificarSenha).toHaveBeenCalledTimes(2 * LIMITE_SENHA.porLoginIp);
  });

  it('mantém o atraso base em toda falha, inclusive no 429', async () => {
    const ip = novoIp();
    for (let i = 0; i <= LIMITE_SENHA.porLoginIp; i++) await POST(pedido({ user: 'ana', pass: 'errada' }, ip));
    expect(pausa).toHaveBeenCalledTimes(LIMITE_SENHA.porLoginIp + 1);
    for (const c of vi.mocked(pausa).mock.calls) expect(c[0]).toBe(800);
  });

  it('outro IP no mesmo login segue até o teto por login', async () => {
    // Bloqueio por login+IP não derruba quem entra de outro lugar.
    const ipA = novoIp();
    for (let i = 0; i <= LIMITE_SENHA.porLoginIp; i++) await POST(pedido({ user: 'ana', pass: 'errada' }, ipA));
    expect((await POST(pedido({ user: 'ana', pass: 'certa-da-ana' }, novoIp()))).status).toBe(200);
  });

  it(`força bruta distribuída num login para em ${LIMITE_SENHA.porLogin} erros, de qualquer IP`, async () => {
    vi.mocked(acharUsuario).mockImplementation(async (l: string) => (l === 'bia' ? ({ ...ANA, login: 'bia' } as never) : null));
    for (let i = 0; i < LIMITE_SENHA.porLogin; i++) {
      expect((await POST(pedido({ user: 'bia', pass: 'errada' }, novoIp()))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'bia', pass: 'errada' }, novoIp()))).status).toBe(429);
  });

  it(`um IP espalhando chutes por vários logins para em ${LIMITE_SENHA.porIp}`, async () => {
    const ip = novoIp();
    for (let i = 0; i < LIMITE_SENHA.porIp; i++) {
      expect((await POST(pedido({ user: `conta-${i}`, pass: 'errada' }, ip))).status).toBe(401);
    }
    expect((await POST(pedido({ user: 'conta-nova', pass: 'errada' }, ip))).status).toBe(429);
  });
});
