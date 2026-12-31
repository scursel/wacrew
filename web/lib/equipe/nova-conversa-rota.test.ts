import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return { ...actual, atendenteDoPedido: vi.fn() };
});
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(), contatosDeIdentidade: vi.fn() }));
vi.mock('./atribuicoes', () => ({ registrar: vi.fn(async () => ({})) }));
vi.mock('./assinatura', async (original) => ({
  ...(await original<typeof import('./assinatura')>()),
  assinar: (t: string) => t,
  deveAssinar: vi.fn(async () => false),
  nomeDeQuemEnvia: vi.fn(async () => 'Ana'),
}));
vi.mock('./quem', () => ({ canonicoGlobal: vi.fn() }));
vi.mock('../data', () => ({ readGroupRecords: vi.fn(async () => []) }));

import { POST } from '../../app/api/atendimento/nova-conversa/route';
import { readGroupRecords } from '../data';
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

  it('a primeira resposta pode chegar depois da repetição e preserva a hora do envio', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ exists: true, jid: '123456789012345@lid' }))
      .mockResolvedValueOnce(Response.json({ ok: true, iniciadoEm: 123 }));
    const resposta = await POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST',
      body: JSON.stringify({ numero: '5511999999999', texto: 'Olá', contaEsperada: 'ana@1', idempotencia: 'a1' }),
    }));
    expect(resposta.status).toBe(200);
    expect(registrar).toHaveBeenCalledWith(telefone, { tipo: 'assumir', por: 'ana', inicioEnvio: 123 });
  });

  it('repara a atribuição se o painel perdeu a primeira confirmação do coletor', async () => {
    const repetir = () => POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST',
      body: JSON.stringify({ numero: '5511999999999', texto: 'Segue o orçamento', contaEsperada: 'ana@1', idempotencia: 'a1' }),
    }));
    let envios = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      if (String(url).endsWith('/check-number')) return Response.json({ exists: true, jid: '123456789012345@lid' });
      if (++envios === 1) throw new DOMException('timeout', 'TimeoutError');
      return Response.json({ ok: true, duplicado: true, iniciadoEm: 123 });
    }));
    expect((await repetir()).status).toBe(502);
    expect(registrar).not.toHaveBeenCalled();
    expect(await (await repetir()).json()).toMatchObject({ ok: true, duplicado: true });
    expect(registrar).toHaveBeenCalledWith(telefone, { tipo: 'assumir', por: 'ana', inicioEnvio: 123 });
  });

  it('com a DM já gravada e a mensagem no histórico, consulta a entrega sem disparar outro envio', async () => {
    const texto = 'Segue o orçamento';
    vi.mocked(readGroupRecords).mockResolvedValueOnce([{ fromMe: true, timestamp: new Date().toISOString(), text: texto }] as never);
    const rotas: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => {
      rotas.push(new URL(String(url)).pathname);
      if (String(url).endsWith('/check-number')) return Response.json({ exists: true, jid: '5511999999999@s.whatsapp.net' });
      return Response.json({ ok: true, duplicado: true, iniciadoEm: 123 });
    }));
    const res = await POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST', body: JSON.stringify({ numero: '5511999999999', texto, contaEsperada: 'ana@1', idempotencia: 'a1' }),
    }));
    expect(res.status).toBe(200);
    expect(rotas).toEqual(['/check-number', '/confirmar-envio']);
    expect(registrar).toHaveBeenCalledWith(telefone, expect.objectContaining({ por: 'ana', tipo: 'assumir' }));
  });

  it('uma DM que apareceu durante o envio só é recuperada com o recibo da mesma conta, sem ler a conversa', async () => {
    const a = await atendenteDoPedido();
    vi.mocked(atendenteDoPedido).mockResolvedValue({ ...a, chats: new Set() });
    const chamar = () => POST(new Request('http://localhost/api/atendimento/nova-conversa', {
      method: 'POST', body: JSON.stringify({ numero: '5511999999999', texto: 'Oi', contaEsperada: 'ana@1', idempotencia: 'pedido' }),
    }));
    let comRecibo = false;
    vi.stubGlobal('fetch', vi.fn(async (url: unknown, init: RequestInit) => {
      if (String(url).endsWith('/check-number')) return Response.json({ exists: true, jid: '5511999999999@s.whatsapp.net' });
      expect(String(url)).toMatch(/\/confirmar-envio$/);
      expect(JSON.parse(String(init.body))).toMatchObject({ rota: '/send', usuario: 'ana', versaoContato: 1, idempotencia: 'pedido' });
      return Response.json(comRecibo ? { ok: true, duplicado: true, iniciadoEm: 123 } : { ok: true });
    }));
    expect((await chamar()).status).toBe(404);
    expect(registrar).not.toHaveBeenCalled();
    comRecibo = true;
    vi.mocked(registrar).mockResolvedValueOnce({ responsavel: 'bia' } as never);
    expect((await chamar()).status).toBe(404);
    vi.mocked(registrar).mockResolvedValueOnce({ responsavel: 'ana' } as never);
    expect((await chamar()).status).toBe(200);
    expect(registrar).toHaveBeenLastCalledWith(telefone, expect.objectContaining({ por: 'ana', soSeNova: true }));
    expect(readGroupRecords).not.toHaveBeenCalled();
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
