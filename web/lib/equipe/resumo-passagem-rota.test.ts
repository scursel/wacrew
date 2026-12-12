import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./quem', () => ({ quemAtendeDoPedido: vi.fn(), canonicoGlobal: vi.fn() }));
vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return { ...actual, atendenteDoPedido: vi.fn() };
});
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(), contatosDeIdentidade: vi.fn() }));
vi.mock('./atribuicoes', () => ({ lerAtribuicoes: vi.fn() }));
vi.mock('./departamentos', () => ({ lerDepartamentos: vi.fn(), departamentosDe: vi.fn(() => []) }));
vi.mock('./usuarios', () => ({ acharUsuario: vi.fn() }));
vi.mock('@/lib/dm-conversa', () => ({ resolverIrmaosDm: vi.fn() }));
vi.mock('@/lib/data-source', () => ({ dsGroupMessages: vi.fn(), dsListGroups: vi.fn() }));
vi.mock('@/lib/contatos-crm', () => ({ obterContatoCrm: vi.fn() }));
vi.mock('@/lib/resumo-conversa', async () => {
  const actual = await vi.importActual<typeof import('@/lib/resumo-conversa')>('@/lib/resumo-conversa');
  return { ...actual, lerResumos: vi.fn() };
});

import { GET } from '../../app/api/atendimento/resumo-passagem/route';
import { atendenteDoPedido } from './acesso';
import { lerAtribuicoes } from './atribuicoes';
import { lerDepartamentos } from './departamentos';
import { slugsExistentes } from './identidade';
import { quemAtendeDoPedido } from './quem';
import { resolverIrmaosDm } from '@/lib/dm-conversa';
import { dsGroupMessages, dsListGroups } from '@/lib/data-source';
import { obterContatoCrm } from '@/lib/contatos-crm';
import { lerResumos } from '@/lib/resumo-conversa';

const pedido = (slug: string) => new Request(`http://localhost/api/atendimento/resumo-passagem?slug=${encodeURIComponent(slug)}`);

describe('GET /api/atendimento/resumo-passagem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(quemAtendeDoPedido).mockResolvedValue({ id: 'ana', nome: 'Ana', papel: 'atendente' });
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set(['chat1']),
    });
    vi.mocked(slugsExistentes).mockResolvedValue(new Set(['chat1']));
    vi.mocked(resolverIrmaosDm).mockResolvedValue({ irmaos: ['chat1'], canonico: 'chat1' });
    vi.mocked(dsGroupMessages).mockResolvedValue([
      { fromMe: false, text: 'Quanto custa o pneu 205?' },
    ] as never);
    vi.mocked(dsListGroups).mockResolvedValue([{ slug: 'chat1', etiquetas: ['pneu'] }] as never);
    vi.mocked(lerResumos).mockResolvedValue({ chat1: { texto: 'Cliente quer preço de pneu.', em: '2026-01-01T00:00:00Z' } });
    vi.mocked(lerAtribuicoes).mockResolvedValue({ chat1: { departamento: 'vendas', origemDepartamento: 'manual', responsavel: 'ana', desde: null } });
    vi.mocked(lerDepartamentos).mockResolvedValue([{ id: 'vendas', nome: 'Vendas', descricao: '', membros: [] }]);
    vi.mocked(obterContatoCrm).mockResolvedValue({
      id: 'chat1', nome: 'Cliente', telefone: '', camposCustom: { veiculo: 'Civic 2021' }, atualizadoEm: '',
    });
  });

  it('monta o rascunho com veículo legado, resumo salvo e pendente', async () => {
    const res = await GET(pedido('chat1'));
    expect(res.status).toBe(200);
    const dados = await res.json();
    expect(dados.pendente).toBe('Quanto custa o pneu 205?');
    expect(dados.departamentoNome).toBe('Vendas');
    expect(dados.sugestao).toContain('Civic 2021');
    expect(dados.sugestao).toContain('Cliente quer preço de pneu.');
    expect(dados.sugestao).toContain('Pendente: Quanto custa o pneu 205?');
  });

  it('slug inválido ou inexistente recusa; fonte que falha não bloqueia', async () => {
    expect((await GET(pedido('../etc'))).status).toBe(400);
    expect((await GET(pedido('outro-chat'))).status).toBe(404);
    vi.mocked(lerResumos).mockRejectedValue(new Error('disco'));
    vi.mocked(obterContatoCrm).mockRejectedValue(new Error('disco'));
    const res = await GET(pedido('chat1'));
    expect(res.status).toBe(200);
    const dados = await res.json();
    expect(dados.sugestao).toContain('Pendente:');
  });
});
