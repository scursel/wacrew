import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assinarSessao, chaveDeSessao, novaSessao, SESSION_COOKIE } from './lib/equipe/sessao';

const USER = 'dono';
const PASS = 'senha-teste';
let tmp = '';
let proxy: (req: NextRequest) => Promise<Response>;

const basic = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`).toString('base64')}`;
const cookieDoDono = (u = USER) => {
  const chave = chaveDeSessao()!;
  return `${SESSION_COOKIE}=${assinarSessao(novaSessao(u, 'dono', 1), chave)}`;
};
const cookieDeAtendente = (login: string, versao: number) => {
  const chave = chaveDeSessao()!;
  return `${SESSION_COOKIE}=${assinarSessao(novaSessao(login, 'atendente', versao), chave)}`;
};

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-proxy-'));
  await mkdir(join(tmp, '.equipe'), { recursive: true });
  await writeFile(
    join(tmp, '.equipe', 'usuarios.json'),
    JSON.stringify([
      { login: 'ana', nome: 'Ana', senha: 'x', ativo: true, versao: 1, chats: ['dm-1'], criadoEm: '', ultimoAcesso: null },
      { login: 'adm', nome: 'Adm', senha: 'x', ativo: true, versao: 1, chats: [], criadoEm: '', ultimoAcesso: null, admin: true },
      { login: 'off', nome: 'Off', senha: 'x', ativo: false, versao: 1, chats: [], criadoEm: '', ultimoAcesso: null },
    ]),
  );
  process.env.WAC_DATA_DIR = tmp;
  process.env.PANEL_USER = USER;
  process.env.PANEL_PASS = PASS;
  process.env.PANEL_SESSION_SECRET = 'segredo-do-teste';
  proxy = (await import('./proxy')).proxy;
});

afterAll(async () => {
  delete process.env.PANEL_USER;
  delete process.env.PANEL_PASS;
  delete process.env.PANEL_SESSION_SECRET;
  await rm(tmp, { recursive: true, force: true });
});

beforeEach(() => {
  process.env.PANEL_USER = USER;
  process.env.PANEL_PASS = PASS;
});

const req = (caminho: string, init: { headers?: Record<string, string>; method?: string } = {}) =>
  new NextRequest(`https://painel.exemplo${caminho}`, init);

describe('proxy — autenticação', () => {
  it('sem PANEL_USER/PANEL_PASS fica aberto', async () => {
    delete process.env.PANEL_USER;
    const res = await proxy(req('/api/status'));
    expect(res.status).toBe(200);
    expect(res.headers.get('location')).toBeNull();
  });

  it('dono entra por Basic Auth ou cookie de sessão', async () => {
    for (const headers of [{ authorization: basic(USER, PASS) }, { cookie: cookieDoDono() }] as Array<Record<string, string>>) {
      const res = await proxy(req('/api/status', { headers }));
      expect(res.status).toBe(200);
    }
  });

  it('Basic com senha errada em rota de dado é 401 sem WWW-Authenticate', async () => {
    const res = await proxy(req('/api/status', { headers: { authorization: basic(USER, 'errada') } }));
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toBeNull();
    expect(await res.text()).toBe('Autenticação necessária.');
  });

  it('sessão de dono com outro login é recusada (401)', async () => {
    const res = await proxy(req('/api/status', { headers: { cookie: cookieDoDono('outro') } }));
    expect(res.status).toBe(401);
  });

  it('navegação sem sessão vai para /login com next', async () => {
    const res = await proxy(
      req('/agenda?x=1', { headers: { 'sec-fetch-dest': 'document', accept: 'text/html' } }),
    );
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('https://painel.exemplo/login?next=%2Fagenda%3Fx%3D1');
  });

  it('navegação na raiz não polui ?next=', async () => {
    const res = await proxy(req('/', { headers: { accept: 'text/html' } }));
    expect(res.headers.get('location')).toBe('https://painel.exemplo/login');
  });

  it('atendente ativo entra na área de atendimento (cookie válido)', async () => {
    const res = await proxy(
      req('/api/atendimento/fila', { headers: { cookie: cookieDeAtendente('ana', 1) } }),
    );
    expect(res.status).toBe(200);
  });

  it('atendente não-dono fica fora da área do dono: 403 em API e redirect em página', async () => {
    const headers = { cookie: cookieDeAtendente('ana', 1) };
    const api = await proxy(req('/api/send', { method: 'POST', headers }));
    expect(api.status).toBe(403);
    expect(await api.text()).toBe('Sem acesso.');
    const pagina = await proxy(
      req('/g/foo', { headers: { ...headers, 'sec-fetch-dest': 'document' } }),
    );
    expect(pagina.status).toBe(307);
    expect(pagina.headers.get('location')).toBe('https://painel.exemplo/atendimento');
  });

  it('conta inativa ou com versão antiga perde a sessão', async () => {
    for (const cookie of [cookieDeAtendente('off', 1), cookieDeAtendente('ana', 2)]) {
      const res = await proxy(req('/api/atendimento/fila', { headers: { cookie } }));
      expect(res.status).toBe(401);
    }
  });

  it('atendente admin alcança a área do dono', async () => {
    const res = await proxy(req('/api/send', { method: 'POST', headers: { cookie: cookieDeAtendente('adm', 1) } }));
    expect(res.status).toBe(200);
  });

  it('rotas públicas não passam pelo proxy (matcher)', async () => {
    const { config } = await import('./proxy');
    const re = new RegExp(`^${config.matcher[0]}$`);
    for (const p of ['/privacidade', '/api/v1/chats', '/api/login', '/api/control/status', '/manifest.webmanifest', '/favicon.ico']) {
      expect(re.test(p)).toBe(false);
    }
    expect(re.test('/api/send')).toBe(true);
    expect(re.test('/api/equipe')).toBe(true);
  });
});
