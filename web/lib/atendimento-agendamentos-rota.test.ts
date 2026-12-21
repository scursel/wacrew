import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./paths')>();
  return {
    ...actual,
    registroDeLinhas: () => ({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1234', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '9876', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }),
  };
});
vi.mock('@/lib/equipe/acesso', async () => {
  const actual = await vi.importActual<typeof import('./equipe/acesso')>('./equipe/acesso');
  return { ...actual, atendenteDoPedido: vi.fn(), exigirChat: vi.fn() };
});
vi.mock('@/lib/agendamento', () => ({
  lerAgendamentos: vi.fn(),
  criarAgendamentoServico: vi.fn(),
}));

import { GET, POST } from '../app/api/atendimento/agendamentos/route';
import { atendenteDoPedido } from '@/lib/equipe/acesso';
import { criarAgendamentoServico, lerAgendamentos } from '@/lib/agendamento';

const pedido = (body: unknown) =>
  new Request('http://localhost/api/atendimento/agendamentos', { method: 'POST', body: JSON.stringify(body) });

describe('atendimento/agendamentos — chave completa por linha', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set(['dm-1']),
    } as never);
    vi.mocked(lerAgendamentos).mockResolvedValue({
      a1: {
        id: 'a1', chave: 'oficina--dm-1', slug: 'dm-1', servico: 'óleo',
        inicio: '2026-12-22T14:00:00.000Z', estado: 'local', criadoEm: '2026-12-21T14:00:00.000Z', criadoPor: 'b',
      },
    } as never);
    vi.mocked(criarAgendamentoServico).mockResolvedValue({
      agendamento: { id: 'novo' }, confirmacaoTexto: 'ok', destinoJid: null,
    } as never);
  });

  it('GET da linha principal não lê agendamento da oficina com o mesmo slug', async () => {
    const res = await GET(new Request('http://localhost/api/atendimento/agendamentos?chave=dm-1'));
    expect(res.status).toBe(200);
    expect((await res.json()).agendamentos).toEqual([]);
  });

  it('POST grava a chave completa no slug, não o slug puro da outra linha', async () => {
    const res = await POST(pedido({
      chave: 'oficina--dm-1', servico: 'óleo', inicio: '2026-12-22T14:00:00.000Z',
    }));
    expect(res.status).toBe(200);
    expect(criarAgendamentoServico).toHaveBeenCalledWith(
      expect.objectContaining({ chave: 'oficina--dm-1', slug: 'oficina--dm-1' }),
    );
  });
});
