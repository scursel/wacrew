import { rmSync } from 'node:fs';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// DATA_DIR temporário com DUAS linhas (principal :4311, oficina :4312) e "open"
// gravado nas duas — o da oficina é velho: o coletor dela está morto (o health
// recusa conexão). O ambiente precisa estar pronto antes do import de ../paths
// (DATA_DIR é lido na avaliação do módulo).
const ammo = await vi.hoisted(async () => {
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = mkdtempSync(join(tmpdir(), 'wac-status-rota-'));
  const data = join(tmp, 'data');
  mkdirSync(join(data, 'linhas', 'oficina'), { recursive: true });
  writeFileSync(
    join(data, '.linhas.json'),
    JSON.stringify({
      versao: 1,
      linhas: [
        {
          id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4311,
          dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true,
        },
        {
          id: 'oficina', rotulo: 'Oficina', cor: 'accent', ultimos4: '9999', controlPort: 4312,
          dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json',
          padrao: false, ativa: true,
        },
      ],
    }),
  );
  const gravado = JSON.stringify({ connection: 'open', qr: 'segredo', pairingCode: null, watchedCount: 0, updatedAt: null });
  writeFileSync(join(data, '.collector-status.json'), gravado);
  writeFileSync(join(data, 'linhas', 'oficina', '.collector-status.json'), gravado);
  const dataDirAnterior = process.env.WAC_DATA_DIR;
  process.env.WAC_DATA_DIR = data;
  return { tmp, dataDirAnterior };
});

const mocks = vi.hoisted(() => ({
  chats: [] as string[],
  exigirChat: vi.fn(),
}));

vi.mock('@/lib/equipe/acesso', () => ({
  atendenteDoPedido: vi.fn(async () => ({ usuario: { login: 'ana', nome: 'Ana' }, chats: new Set(mocks.chats) })),
  exigirChat: mocks.exigirChat,
  respostaDeErro: (e: unknown) =>
    Response.json(
      { error: e instanceof Error ? e.message : String(e) },
      { status: (e as { status?: number } | null)?.status ?? 500 },
    ),
}));

const fetchMock = vi.fn();

afterAll(() => {
  rmSync(ammo.tmp, { recursive: true, force: true });
  // Devolve o ambiente para não vazar WAC_DATA_DIR para o próximo arquivo no worker.
  if (ammo.dataDirAnterior === undefined) delete process.env.WAC_DATA_DIR;
  else process.env.WAC_DATA_DIR = ammo.dataDirAnterior;
});
afterEach(() => vi.unstubAllGlobals());

beforeEach(() => {
  vi.resetModules(); // o cache de saúde e os readers vivem no módulo
  mocks.chats = ['dm-333', 'oficina--dm-111', 'oficina--dm-222'];
  mocks.exigirChat.mockReset();
  mocks.exigirChat.mockImplementation((a: { chats: Set<string> }, slug: string) => {
    if (!a.chats.has(slug)) throw Object.assign(new Error('não encontrado'), { status: 404 });
  });
  // Health: a principal responde; a oficina recusa conexão (coletor morto).
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (url: unknown) => {
    if (String(url).includes(':4312')) throw new Error('ECONNREFUSED');
    return new Response('{}');
  });
  vi.stubGlobal('fetch', fetchMock);
});

const consultar = async (query = '') => {
  const { GET } = await import('../app/api/atendimento/status/route');
  const res = await GET(new Request(`http://localhost/api/atendimento/status${query}`));
  return { status: res.status, corpo: (await res.json()) as Record<string, unknown> };
};

describe('GET /api/atendimento/status', () => {
  it('conversa da oficina responde offline na LINHA dela com a principal viva (e não vaza o QR)', async () => {
    const { status, corpo } = await consultar('?slug=oficina--dm-111');
    expect(status).toBe(200);
    expect(corpo).toEqual({ connection: 'offline', linha: 'oficina', rotulo: 'Oficina' });
    expect(JSON.stringify(corpo)).not.toContain('segredo');
    expect(mocks.exigirChat.mock.calls[0]?.[1]).toBe('oficina--dm-111');
  });

  it('conversa da linha principal responde open', async () => {
    const { status, corpo } = await consultar('?slug=dm-333');
    expect(status).toBe(200);
    expect(corpo).toEqual({ connection: 'open', linha: 'principal', rotulo: 'Principal' });
    expect(JSON.stringify(corpo)).not.toContain('segredo');
  });

  it('chat fora da lista do atendente responde 404 sem consultar o coletor', async () => {
    const { status } = await consultar('?slug=oficina--dm-999');
    expect(status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sem slug, lista as linhas com conversa liberada e identifica a desconectada', async () => {
    const { status, corpo } = await consultar();
    expect(status).toBe(200);
    expect(corpo).toEqual({
      linhas: [
        { id: 'principal', rotulo: 'Principal', connection: 'open' },
        { id: 'oficina', rotulo: 'Oficina', connection: 'offline' },
      ],
    });
  });

  it('atendente sem nenhuma conversa cai na linha padrão', async () => {
    mocks.chats = [];
    const { status, corpo } = await consultar();
    expect(status).toBe(200);
    expect(corpo).toEqual({ linhas: [{ id: 'principal', rotulo: 'Principal', connection: 'open' }] });
  });
});
