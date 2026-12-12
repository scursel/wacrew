import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./equipe/acesso', async () => {
  const actual = await vi.importActual<typeof import('./equipe/acesso')>('./equipe/acesso');
  return { ...actual, atendenteDoPedido: vi.fn() };
});
vi.mock('./jobs', () => ({
  listarJobs: vi.fn(),
  aprovarJob: vi.fn(async (id: string) => ({ id, estado: 'agendada' })),
  dispensarJob: vi.fn(async (id: string) => ({ id, estado: 'cancelada' })),
}));

import { POST } from '../app/api/atendimento/jobs/route';
import { atendenteDoPedido } from './equipe/acesso';
import { aprovarJob, dispensarJob, listarJobs } from './jobs';

const pedido = (body: unknown) =>
  new Request('http://localhost/api/atendimento/jobs', { method: 'POST', body: JSON.stringify(body) });

const jobBase = {
  tipo: 'ausencia' as const,
  texto: 'Fora do horário',
  executarEm: '2026-12-15T00:30:00.000Z',
  criadoEm: '2026-12-15T00:30:00.000Z',
  criadoPor: 'ausencia',
  tentativas: 0,
};

describe('POST /api/atendimento/jobs: autorização pelo job armazenado (A2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set(['dm-1']),
    } as never);
    vi.mocked(listarJobs).mockResolvedValue([
      { ...jobBase, id: 'job-meu', chave: 'dm-1', slug: 'dm-1', jid: '5511@s.whatsapp.net', estado: 'aguardando_aprovacao' },
      { ...jobBase, id: 'job-dela', chave: 'dm-2', slug: 'dm-2', jid: '5512@s.whatsapp.net', estado: 'aguardando_aprovacao' },
    ] as never);
  });

  it('aprovar job de conversa não liberada é 404 mesmo com chave liberada no corpo', async () => {
    const res = await POST(pedido({ id: 'job-dela', chave: 'dm-1', acao: 'aprovar' }));
    expect(res.status).toBe(404);
    expect(aprovarJob).not.toHaveBeenCalled();
  });

  it('dispensar job de conversa não liberada é 404', async () => {
    const res = await POST(pedido({ id: 'job-dela', chave: 'dm-1', acao: 'dispensar' }));
    expect(res.status).toBe(404);
    expect(dispensarJob).not.toHaveBeenCalled();
  });

  it('aprovar job da própria conversa liberada segue o fluxo', async () => {
    const res = await POST(pedido({ id: 'job-meu', chave: 'dm-1', acao: 'aprovar' }));
    expect(res.status).toBe(200);
    expect(aprovarJob).toHaveBeenCalledWith('job-meu');
  });
});
