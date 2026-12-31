import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { permissoesMensagem } from '../acoes-mensagem';
import { type MessageRecord, readGroupRecords } from '../data';
import { POST as editar } from '../../app/api/atendimento/editar/route';
import { POST as apagar } from '../../app/api/atendimento/apagar/route';
import { POST as reagir } from '../../app/api/atendimento/reagir/route';
import { POST as editarPainel } from '../../app/api/edit-message/route';
import { POST as apagarPainel } from '../../app/api/delete-message/route';
import { POST as reagirPainel } from '../../app/api/react/route';

vi.mock('../data', () => ({ readGroupRecords: vi.fn() }));
vi.mock('./acesso', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./acesso')>()),
  atendenteDoPedido: async () => ({ usuario: { login: 'bia' }, chats: new Set(['dm-111']) }),
  irmaosLiberados: async () => ['dm-111', 'dm-222'],
}));
vi.mock('./assinatura', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./assinatura')>()),
  deveAssinar: async () => true,
  nomeDeQuemEnvia: async () => 'Bia',
}));

const enviada: MessageRecord = {
  id: 'alvo', group: 'Cliente', groupJid: '222@lid', sender: 'eu', senderName: 'Bia',
  type: 'text', text: 'Mensagem', timestamp: '2026-12-27T13:05:00Z', mediaPath: null, quotedText: null,
  fromMe: true, ator: 'painel', usuario: 'bia',
};

describe('Comandos do balão', () => {
  it('distingue a conta compartilhada de quem escreveu', () => {
    expect(permissoesMensagem(enviada, 'bia')).toMatchObject({ editar: true, apagar: true });
    expect(permissoesMensagem(enviada, 'ana')).toMatchObject({ editar: false, apagar: false });
    expect(permissoesMensagem({ ...enviada, ator: undefined }, 'bia').apagar).toBe(false);
    expect(permissoesMensagem({ ...enviada, usuario: undefined }, null).apagar).toBe(true);
    expect(permissoesMensagem({ ...enviada, fromMe: false }, null)).toMatchObject({ editar: false, apagar: false });
  });

  it('não oferece edição para mídia nem ações para uma chamada ou mensagem apagada', () => {
    expect(permissoesMensagem({ ...enviada, type: 'image' }, 'bia')).toMatchObject({ editar: false, apagar: true });
    expect(permissoesMensagem({ ...enviada, type: 'call' }, null).disponivel).toBe(false);
    expect(permissoesMensagem({ ...enviada, deleted: true }, null)).toEqual({ disponivel: false, editar: false, apagar: false });
  });
});

describe('Ações de mensagem no atendimento', () => {
  const controle = vi.fn(async (_url: string, _opcoes: RequestInit) => Response.json({ ok: true }));
  const pedido = (msgId: string, slug = 'dm-111') => new Request('http://localhost/', {
    method: 'POST', body: JSON.stringify({ msgId, slug, texto: '*Bia:*\nCorrigida', jid: 'ignorar@g.us', emoji: '👍' }),
  });

  beforeEach(() => {
    controle.mockReset();
    vi.stubGlobal('fetch', controle);
    vi.mocked(readGroupRecords).mockImplementation(async (slug) => slug === 'dm-222'
      ? [enviada, { ...enviada, id: 'recebida', fromMe: false }, { ...enviada, id: 'outra', usuario: 'ana' }]
      : []);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([editar, apagar, reagir, editarPainel, apagarPainel, reagirPainel])(
    'ação sem confirmação retorna 502 e preserva a recusa comprovada do controle (%#)',
    async (acao) => {
      const executar = () => acao([editar, apagar, reagir].includes(acao)
        ? pedido('alvo')
        : new Request('http://localhost/', {
            method: 'POST', body: JSON.stringify({ jid: '222@lid', msgId: 'alvo', emoji: '👍', text: 'oi' }),
          }));
      controle.mockResolvedValueOnce(Response.json({ error: 'Timeout' }))
        .mockResolvedValueOnce(new Response('<html>', { status: 504 }))
        .mockRejectedValueOnce(new TypeError('reset'))
        .mockResolvedValueOnce(Response.json({ error: 'recusa' }, { status: 422 }));
      for (let i = 0; i < 3; i++) {
        const res = await executar();
        expect(res.status).toBe(502);
        expect((await res.json()).error).toContain('Confira a conversa');
      }
      const recusa = await executar();
      expect(recusa.status).toBe(422);
      expect((await recusa.json()).error).toBe('recusa');
    },
  );

  it.each([editar, apagar])('recusa alvos fora da conversa ou sem autoria do login', async (acao) => {
    expect((await acao(pedido('alvo', 'outro'))).status).toBe(404);
    expect((await acao(pedido('ausente'))).status).toBe(404);
    expect((await acao(pedido('recebida'))).status).toBe(403);
    expect((await acao(pedido('outra'))).status).toBe(403);
    expect(controle).not.toHaveBeenCalled();
  });

  it('usa o JID do registro permitido em DM partida e evita duplicar a assinatura', async () => {
    expect((await editar(pedido('alvo'))).status).toBe(200);
    expect((await apagar(pedido('alvo'))).status).toBe(200);
    expect(controle.mock.calls.map(([, opcoes]) => JSON.parse(String(opcoes.body)))).toEqual([
      { jid: '222@lid', msgId: 'alvo', text: '*Bia:*\nCorrigida' },
      { jid: '222@lid', msgId: 'alvo', fromMe: true },
    ]);
  });
});
