import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./data', () => ({ listGroups: vi.fn(), readGroupRecords: vi.fn() }));
vi.mock('./dm-irmaos', () => ({
  fundirMensagens: vi.fn((x: unknown[]) => x[0] ?? []),
  slugsIrmaosDeDm: vi.fn((s: string) => [s]),
}));
vi.mock('./equipe/identidade', () => ({ contatosDeIdentidadeDaLinha: vi.fn() }));
vi.mock('./paths', async () => {
  const actual = await vi.importActual<typeof import('./paths')>('./paths');
  return { ...actual, registroDeLinhas: vi.fn(() => { throw new Error('sem registro'); }) };
});
vi.mock('./expediente-web', () => ({ lerExpedienteWeb: vi.fn() }));
vi.mock('./expediente-comum', () => ({
  somarMinutosUteis: vi.fn((base: Date, min: number) => new Date(base.getTime() + min * 60_000)),
}));
vi.mock('./jobs', () => ({
  aprovarJob: vi.fn(),
  criarJob: vi.fn(),
  dispensarJob: vi.fn(),
  listarJobs: vi.fn(),
  listarJobsDaLinhaEstrito: vi.fn(),
}));
vi.mock('./orcamentos', async () => {
  const actual = await vi.importActual<typeof import('./orcamentos')>('./orcamentos');
  return {
    ...actual,
    alterarOrcamentos: vi.fn(async (mudar: (s: { registros: Record<string, unknown> }) => void) => {
      const atual = await (await import('./orcamentos')).lerOrcamentos();
      const s = { ...atual, registros: { ...atual.registros } };
      mudar(s as never);
      return s;
    }),
    criarRegistroOrcamento: vi.fn(),
    lerOrcamentos: vi.fn(),
    registroAtual: vi.fn(),
    resumirOrcamentos: vi.fn(),
    textoFollowup: vi.fn(() => 'texto'),
    transicionarRegistroOrcamento: vi.fn(),
  };
});
vi.mock('./triage', () => ({ readTriage: vi.fn() }));

import { listGroups, readGroupRecords } from './data';
import { contatosDeIdentidadeDaLinha } from './equipe/identidade';
import { lerExpedienteWeb } from './expediente-web';
import { criarJob, dispensarJob, listarJobs, listarJobsDaLinhaEstrito } from './jobs';
import { alterarOrcamentos, criarRegistroOrcamento, lerOrcamentos, registroAtual, resumirOrcamentos } from './orcamentos';
import { registrarOrcamentoEnviado, resumoCompletoOrcamento } from './orcamento-servico';
import { readTriage } from './triage';

const msgBase = [{
  groupJid: '5511999999999@s.whatsapp.net',
  fromMe: true,
  id: 'm1',
  timestamp: '2026-12-01T10:00:00.000Z',
  type: 'text',
}];

const regBase = (over: Record<string, unknown> = {}) => ({
  id: 'reg-1',
  chave: 'dm-1',
  status: 'enviado',
  criadoEm: '2026-12-01T10:00:00.000Z',
  atualizadoEm: '2026-12-01T10:00:00.000Z',
  enviadoPor: 'ana',
  historico: [],
  followups: { h24Em: '2026-12-02T10:00:00.000Z', h48Em: '2026-12-03T10:00:00.000Z' },
  ...over,
});

function storeCom(registro: ReturnType<typeof regBase>) {
  return {
    manual: {}, removidos: {}, visao: {},
    registros: { [registro.id]: registro },
    config: {},
  } as never;
}

describe('orçamento: reconciliação e novo orçamento', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(alterarOrcamentos).mockImplementation(async (mudar) => {
      const atual = await lerOrcamentos();
      const s = { ...atual, registros: { ...atual.registros } };
      mudar(s as never);
      vi.mocked(lerOrcamentos).mockResolvedValue(s as never);
      return s;
    });
    vi.mocked(contatosDeIdentidadeDaLinha).mockResolvedValue({} as never);
    vi.mocked(listGroups).mockResolvedValue([]);
    vi.mocked(lerExpedienteWeb).mockResolvedValue({} as never);
    vi.mocked(readTriage).mockResolvedValue({ autonomo: {} } as never);
    vi.mocked(lerOrcamentos).mockResolvedValue(storeCom(regBase()));
    vi.mocked(resumirOrcamentos).mockReturnValue({ total: 1, ultimo: null, manual: false });
  });

  it('reconciliação não sobrescreve decisão manual aprovado/recusado', async () => {
    // Releitura no momento da escrita já traz a decisão manual.
    const decidido = regBase({ status: 'recusado' });
    vi.mocked(registroAtual).mockReturnValue(regBase() as never);
    vi.mocked(listarJobs).mockResolvedValue([{
      id: 'j48', tipo: 'followup-orcamento', chave: 'dm-1', slug: 'dm-1', estado: 'enviada',
      payload: { registroId: 'reg-1', etapa: 'h48' },
    }] as never);
    const alterarImpl = vi.mocked(alterarOrcamentos).getMockImplementation()!;
    vi.mocked(alterarOrcamentos).mockImplementation(async (mudar) => {
      // Simula: entre a leitura e a escrita, o operador recusou.
      vi.mocked(lerOrcamentos).mockResolvedValue(storeCom(decidido));
      return alterarImpl(mudar as never);
    });

    const resumo = await resumoCompletoOrcamento('dm-1');
    expect(resumo.registro?.status).toBe('recusado');
    const persistido = await lerOrcamentos();
    expect(persistido.registros['reg-1']?.status).toBe('recusado');
  });

  it('novo orçamento cancela follow-ups pendentes do anterior', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const anterior = regBase({ id: 'reg-antigo' });
    vi.mocked(registroAtual).mockReturnValue(anterior as never);
    vi.mocked(lerOrcamentos).mockResolvedValue(storeCom(anterior));
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([
      { id: 'j24', tipo: 'followup-orcamento', chave: 'dm-1', slug: 'dm-1', estado: 'agendada', payload: { registroId: 'reg-antigo', etapa: 'h24' } },
      { id: 'j48', tipo: 'followup-orcamento', chave: 'dm-1', slug: 'dm-1', estado: 'aguardando_aprovacao', payload: { registroId: 'reg-antigo', etapa: 'h48' } },
    ] as never);
    vi.mocked(listarJobs).mockResolvedValue([
      { id: 'j24', tipo: 'followup-orcamento', chave: 'dm-1', slug: 'dm-1', estado: 'agendada', payload: { registroId: 'reg-antigo', etapa: 'h24' } },
      { id: 'j48', tipo: 'followup-orcamento', chave: 'dm-1', slug: 'dm-1', estado: 'aguardando_aprovacao', payload: { registroId: 'reg-antigo', etapa: 'h48' } },
    ] as never);
    vi.mocked(dispensarJob).mockResolvedValue({} as never);
    vi.mocked(criarRegistroOrcamento).mockResolvedValue(regBase({ id: 'reg-novo', criadoEm: '2026-12-10T10:00:00.000Z' }) as never);
    vi.mocked(criarJob).mockImplementation(async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never);

    await registrarOrcamentoEnviado({ slug: 'dm-1', por: 'ana', agora: new Date('2026-12-10T10:00:00.000Z') });
    expect(dispensarJob).toHaveBeenCalledWith('j24');
    expect(dispensarJob).toHaveBeenCalledWith('j48');
  });
});
