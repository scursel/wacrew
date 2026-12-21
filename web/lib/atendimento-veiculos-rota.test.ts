import { beforeEach, describe, expect, it, vi } from 'vitest';

const REGISTRO = {
  versao: 1 as const,
  linhas: [
    {
      id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1234',
      controlPort: 4310, dataDir: '.', authDir: '../auth',
      groupsConfig: '../groups.config.json', padrao: true, ativa: true,
    },
  ],
};

vi.mock('@/lib/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./paths')>();
  return { ...actual, registroDeLinhas: () => REGISTRO };
});
vi.mock('@/lib/equipe/acesso', async () => {
  const actual = await vi.importActual<typeof import('./equipe/acesso')>('./equipe/acesso');
  return {
    ...actual,
    atendenteDoPedido: vi.fn(),
    exigirChat: vi.fn(),
    irmaosLiberados: vi.fn(async () => []),
  };
});
vi.mock('@/lib/contatos-crm', () => ({
  lerContatosCrm: vi.fn(),
  salvarVeiculosDoContato: vi.fn(),
}));

import { GET, POST } from '../app/api/atendimento/veiculos/route';
import { atendenteDoPedido } from '@/lib/equipe/acesso';
import { lerContatosCrm, salvarVeiculosDoContato } from '@/lib/contatos-crm';

const fora = {
  id: 'oficina--dm-1', nome: 'Cliente Oficina', telefone: '',
  veiculos: [{ id: 'v1', marca: 'Fiat', modelo: 'Uno', principal: true }],
  atualizadoEm: '2026-12-21T12:00:00.000Z',
};

describe('atendimento/veiculos — nenhuma chave crua de outra linha', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set(['dm-1']),
    } as never);
    vi.mocked(lerContatosCrm).mockResolvedValue({ 'oficina--dm-1': fora } as never);
    vi.mocked(salvarVeiculosDoContato).mockResolvedValue({ ...fora, id: 'oficina-dm-1' } as never);
  });

  it('GET de chave de linha desconhecida não lê o contato `oficina--dm-1`', async () => {
    const res = await GET(new Request('http://localhost/api/atendimento/veiculos?chave=oficina--dm-1'));
    expect(res.status).toBe(200);
    expect((await res.json()).veiculos ?? []).toEqual([]);
  });

  it('POST não inclui a chave crua `oficina--dm-1` nos ids gravados', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/veiculos', {
      method: 'POST',
      body: JSON.stringify({ chave: 'oficina--dm-1', veiculos: [{ marca: 'VW', modelo: 'Gol' }] }),
    }));
    expect(res.status).toBe(200);
    const ids = vi.mocked(salvarVeiculosDoContato).mock.calls[0]?.[0].ids ?? [];
    expect(ids).not.toContain('oficina--dm-1');
  });
});
