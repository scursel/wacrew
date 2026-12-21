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
vi.mock('@/lib/jobs', () => ({
  listarJobs: vi.fn(),
  aprovarJob: vi.fn(),
  dispensarJob: vi.fn(),
}));
vi.mock('@/lib/orcamentos', () => ({ lerOrcamentos: vi.fn(), marcarOrcamento: vi.fn() }));
vi.mock('@/lib/orcamento-servico', () => ({
  registrarOrcamentoEnviado: vi.fn(),
  resumoCompletoOrcamento: vi.fn(async () => ({})),
  transicionarOrcamento: vi.fn(),
}));

import { POST } from '../app/api/atendimento/orcamentos/route';
import { atendenteDoPedido } from '@/lib/equipe/acesso';
import { aprovarJob, dispensarJob, listarJobs } from '@/lib/jobs';
import { lerOrcamentos } from '@/lib/orcamentos';

const pedido = (body: unknown) =>
  new Request('http://localhost/api/atendimento/orcamentos', { method: 'POST', body: JSON.stringify(body) });

const job = (payload?: Record<string, unknown>) => ({
  id: 'j1', tipo: 'followup-orcamento', chave: 'oficina--dm-1', slug: 'dm-1',
  jid: '5511@s.whatsapp.net', texto: 'oi', executarEm: '2026-12-22T12:00:00.000Z',
  estado: 'aguardando_aprovacao', criadoEm: '2026-12-21T12:00:00.000Z', criadoPor: 'x', tentativas: 0,
  ...(payload ? { payload } : {}),
});

describe('atendimento/orcamentos — follow-up só pela chave completa', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set(['dm-1']),
    } as never);
    vi.mocked(listarJobs).mockResolvedValue([job({ registroId: 'r1' })] as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      registros: { r1: { id: 'r1', chave: 'dm-1' } },
    } as never);
  });

  it('não aprova job da oficina (mesmo slug) a partir da conversa da principal', async () => {
    const res = await POST(pedido({ acao: 'followup-aprovar', chave: 'dm-1', jobId: 'j1' }));
    expect(res.status).toBe(404);
    expect(aprovarJob).not.toHaveBeenCalled();
  });

  it('não dispensa job da oficina mesmo sem registroId', async () => {
    vi.mocked(listarJobs).mockResolvedValue([job()] as never);
    const res = await POST(pedido({ acao: 'followup-dispensar', chave: 'dm-1', jobId: 'j1' }));
    expect(res.status).toBe(404);
    expect(dispensarJob).not.toHaveBeenCalled();
  });
});
