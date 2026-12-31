import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return { ...actual, atendenteDoPedido: vi.fn() };
});
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(), contatosDeIdentidade: vi.fn() }));
vi.mock('./atribuicoes', () => ({ registrar: vi.fn(async () => ({})) }));
vi.mock('./assinatura', () => ({
  assinar: (t: string) => t,
  deveAssinar: vi.fn(async () => false),
  nomeDeQuemEnvia: vi.fn(async () => 'Ana'),
}));
vi.mock('./quem', () => ({ canonicoGlobal: vi.fn() }));
vi.mock('../data', () => ({ readGroupRecords: vi.fn(async () => []) }));

import { POST } from '../../app/api/atendimento/nova-conversa/route';
import { atendenteDoPedido } from './acesso';
import { registrar } from './atribuicoes';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { canonicoGlobal } from './quem';

const telefone = 'dm-5511999999999';
const lid = 'dm-123456789012345';

describe('rota nova-conversa: atribuição no slug canônico (item 6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([telefone]),
    } as never);
    // O check-number devolveu o jid em LID (slug cru = dm-<lid>), mas a conversa
    // já existe pelo telefone, que é a chave canônica da atribuição.
    vi.mocked(slugsExistentes).mockResolvedValue(new Set([telefone]));
    vi.mocked(contatosDeIdentidade).mockResolvedValue({
      names: new Map(), ownIds: new Set(), teamIds: new Set(),
      phones: new Map([['123456789012345', '5511999999999']]), lids: new Set(['123456789012345']), hasSidecar: true,
    } as never);
    vi.mocked(canonicoGlobal).mockResolvedValue((s: string) => (s === lid ? telefone : s));
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      if (String(url).includes('check-number')) {
        return new Response(JSON.stringify({ exists: true, jid: '123456789012345@lid' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }));
  });

  it('recusa outra conta antes de consultar o número', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST',
      body: JSON.stringify({ numero: '5511999999999', texto: 'Orçamento', contaEsperada: 'bia@1' }),
    }));
    expect(res.status).toBe(409);
    expect(fetch).not.toHaveBeenCalled();
    expect(registrar).not.toHaveBeenCalled();
  });

  it('registra o assumir na chave canônica que a Caixa lê, não no slug cru', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST',
      body: JSON.stringify({ numero: '5511999999999', texto: 'Orçamento de pneus para o carro do cliente', contaEsperada: 'ana@1', idempotencia: 'pedido-1' }),
    }));
    expect(res.status).toBe(200);
    expect(JSON.parse(String(vi.mocked(fetch).mock.calls[1]?.[1]?.body)).idempotencia).toBe('pedido-1');
    expect(registrar).toHaveBeenCalledWith(telefone, { tipo: 'assumir', por: 'ana' });
  });
});
