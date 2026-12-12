import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./quem', () => ({ quemAtendeDoPedido: vi.fn(), canonicoGlobal: vi.fn() }));
vi.mock('./chave-conversa', () => ({ chaveCanonicoDaConversa: vi.fn() }));
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(async () => new Set(['dm-5511999999999', 'dm-123456789012345'])) }));
vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return { ...actual, atendenteDoPedido: vi.fn(), exigirChat: vi.fn() };
});

import { GET, POST } from '../../app/api/atendimento/presenca-interna/route';
import { chaveCanonicoDaConversa } from './chave-conversa';
import { limparPresencaInterna } from './presenca-interna';
import { quemAtendeDoPedido } from './quem';

const pedido = (url: string, body?: unknown) =>
  new Request(url, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });

describe('presenca-interna: sala pela chave canônica (DM partida se vê)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    limparPresencaInterna();
    vi.mocked(chaveCanonicoDaConversa).mockImplementation(async (s: string) =>
      s === 'dm-123456789012345' ? 'dm-5511999999999' : s,
    );
  });

  it('quem está pelo LID aparece para quem abriu pelo telefone (e vice-versa)', async () => {
    vi.mocked(quemAtendeDoPedido).mockResolvedValueOnce({ id: 'ana', nome: 'Ana', papel: 'atendente' } as never);
    const post = await POST(pedido('http://x/api/atendimento/presenca-interna', { slug: 'dm-123456789012345', estado: 'digitando' }));
    expect(post.status).toBe(200);

    vi.mocked(quemAtendeDoPedido).mockResolvedValueOnce({ id: 'bia', nome: 'Bia', papel: 'atendente' } as never);
    const get = await GET(pedido('http://x/api/atendimento/presenca-interna?slug=dm-5511999999999'));
    expect(get.status).toBe(200);
    const corpo = (await get.json()) as { outros: Array<{ login: string; estado: string }> };
    expect(corpo.outros).toEqual([expect.objectContaining({ login: 'ana', estado: 'digitando' })]);
  });
});
