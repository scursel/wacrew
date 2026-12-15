import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./data', () => ({ listGroups: vi.fn(), readGroupRecords: vi.fn() }));
vi.mock('./dm-irmaos', () => ({
  fundirMensagens: vi.fn((x: unknown[]) => x[0] ?? []),
  slugsIrmaosDeDm: vi.fn((s: string) => [s.includes('--') ? s.slice(s.indexOf('--') + 2) : s]),
}));
vi.mock('./equipe/identidade', () => ({ contatosDeIdentidadeDaLinha: vi.fn() }));
vi.mock('./paths', async () => {
  const actual = await vi.importActual<typeof import('./paths')>('./paths');
  return {
    ...actual,
    registroDeLinhas: vi.fn(() => {
      throw new Error('sem registro no teste');
    }),
  };
});
vi.mock('./expediente-web', () => ({ lerExpedienteWeb: vi.fn() }));
vi.mock('./expediente-comum', () => ({
  somarMinutosUteis: vi.fn(
    (base: Date, min: number) => new Date(base.getTime() + min * 60_000),
  ),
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
      const s = {
        manual: {},
        removidos: {},
        visao: {},
        registros: {} as Record<string, { id: string; followups?: Record<string, string> }>,
        config: {},
      };
      const atual = await (await import('./orcamentos')).lerOrcamentos();
      Object.assign(s, atual);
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
import { somarMinutosUteis } from './expediente-comum';
import { lerExpedienteWeb } from './expediente-web';
import { criarJob, listarJobsDaLinhaEstrito } from './jobs';
import { criarRegistroOrcamento, lerOrcamentos, registroAtual } from './orcamentos';
import { registrarOrcamentoEnviado } from './orcamento-servico';
import { readTriage } from './triage';

const msgBase = [
  {
    groupJid: '5511999999999@s.whatsapp.net',
    fromMe: true,
    id: 'm1',
    timestamp: '2026-12-01T10:00:00.000Z',
    type: 'text',
  },
];

describe('registrarOrcamentoEnviado — destino e retomada parcial', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(contatosDeIdentidadeDaLinha).mockResolvedValue({} as never);
    vi.mocked(listGroups).mockResolvedValue([]);
    vi.mocked(lerExpedienteWeb).mockResolvedValue({} as never);
    vi.mocked(readTriage).mockResolvedValue({ autonomo: {} } as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: {},
      config: {},
    } as never);
    vi.mocked(registroAtual).mockReturnValue(null);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([]);
    vi.mocked(criarRegistroOrcamento).mockImplementation(async (chave, opts) =>
      ({
        id: 'reg-novo',
        chave,
        status: 'enviado',
        criadoEm: (opts.agora ?? new Date()).toISOString(),
        atualizadoEm: (opts.agora ?? new Date()).toISOString(),
        enviadoPor: opts.por,
        historico: [],
        followups: {},
        itens: opts.itens,
        totalCentavos: opts.totalCentavos,
        veiculoId: opts.veiculoId,
      }) as never,
    );
  });

  it('recusa sem jid antes de criar registro', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue([]);
    await expect(registrarOrcamentoEnviado({ slug: 'dm-1', por: 'ana' })).rejects.toThrow(
      'destino do follow-up',
    );
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).not.toHaveBeenCalled();
  });

  it('retoma h48 faltante sem duplicar h24; vencimento a partir de criadoEm', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const criadoEm = '2026-12-01T10:00:00.000Z';
    const registro = {
      id: 'reg-1',
      chave: 'dm-1',
      status: 'enviado',
      criadoEm,
      atualizadoEm: criadoEm,
      enviadoPor: 'ana',
      historico: [],
      followups: { h24Em: '2026-12-02T10:00:00.000Z' },
    };
    vi.mocked(registroAtual).mockReturnValue(registro as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: { 'reg-1': registro },
      config: {},
    } as never);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([
      {
        id: 'job-h24',
        tipo: 'followup-orcamento',
        chave: 'dm-1',
        slug: 'dm-1',
        estado: 'aguardando_aprovacao',
        payload: { registroId: 'reg-1', etapa: 'h24' },
        executarEm: '2026-12-02T10:00:00.000Z',
      },
    ] as never);
    vi.mocked(criarJob).mockImplementation(
      async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never,
    );

    const tentativa = new Date('2026-12-10T18:00:00.000Z');
    const out = await registrarOrcamentoEnviado({ slug: 'dm-1', por: 'ana', agora: tentativa });
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).toHaveBeenCalledTimes(1);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        chave: 'dm-1',
        slug: 'dm-1',
        payload: expect.objectContaining({ registroId: 'reg-1', etapa: 'h48' }),
      }),
    );
    expect(somarMinutosUteis).toHaveBeenCalledWith(
      new Date(criadoEm),
      1440,
      expect.anything(),
    );
    expect(somarMinutosUteis).toHaveBeenCalledWith(
      new Date(criadoEm),
      2880,
      expect.anything(),
    );
    expect(out.followups.some((j) => j.payload?.etapa === 'h24')).toBe(true);
    expect(out.followups.some((j) => j.payload?.etapa === 'h48')).toBe(true);
  });

  it('grava chave composta e slug local; não recria lembrete dispensado; preserva vencimento', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const vencimentoOriginal = '2026-12-03T15:00:00.000Z';
    const regPreserve = {
      id: 'reg-2',
      chave: 'oficina--dm-5511999999999',
      status: 'enviado',
      criadoEm: '2026-12-01T10:00:00.000Z',
      atualizadoEm: '2026-12-01T10:00:00.000Z',
      enviadoPor: 'ana',
      historico: [],
      followups: { h48Em: vencimentoOriginal },
    };
    vi.mocked(registroAtual).mockReturnValue(regPreserve as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: { 'reg-2': regPreserve },
      config: {},
    } as never);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([
      {
        id: 'job-h24',
        tipo: 'followup-orcamento',
        chave: 'oficina--dm-5511999999999',
        slug: 'dm-5511999999999',
        estado: 'cancelada',
        payload: { registroId: 'reg-2', etapa: 'h24' },
        executarEm: '2026-12-02T10:00:00.000Z',
      },
    ] as never);
    vi.mocked(criarJob).mockImplementation(
      async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never,
    );

    const out = await registrarOrcamentoEnviado({
      slug: 'oficina--dm-5511999999999',
      por: 'ana',
    });
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).toHaveBeenCalledTimes(1);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        chave: 'oficina--dm-5511999999999',
        slug: 'dm-5511999999999',
        executarEm: vencimentoOriginal,
        payload: expect.objectContaining({ etapa: 'h48' }),
      }),
    );
    expect(vi.mocked(criarJob).mock.calls.some((c) => c[0]?.payload?.etapa === 'h24')).toBe(
      false,
    );
    expect(out.followups.some((j) => j.payload?.etapa === 'h48')).toBe(true);
    expect(contatosDeIdentidadeDaLinha).toHaveBeenCalled();
  });

  it('falha real em listarJobsDaLinhaEstrito na retomada propaga erro sem jobs', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const registro = {
      id: 'reg-3',
      chave: 'dm-1',
      status: 'enviado',
      criadoEm: '2026-12-01T10:00:00.000Z',
      atualizadoEm: '2026-12-01T10:00:00.000Z',
      enviadoPor: 'ana',
      historico: [],
      followups: { h24Em: '2026-12-02T10:00:00.000Z' },
    };
    vi.mocked(registroAtual).mockReturnValue(registro as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: { 'reg-3': registro },
      config: {},
    } as never);
    vi.mocked(listarJobsDaLinhaEstrito).mockRejectedValue(new Error('coletor fora'));

    await expect(registrarOrcamentoEnviado({ slug: 'dm-1', por: 'ana' })).rejects.toThrow(
      /não foi possível listar lembretes/,
    );
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).not.toHaveBeenCalled();
  });

  it('falha na leitura antes de orçamento novo não cria registro', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    vi.mocked(registroAtual).mockReturnValue(null);
    vi.mocked(listarJobsDaLinhaEstrito).mockRejectedValue(new Error('offline'));

    await expect(registrarOrcamentoEnviado({ slug: 'dm-1', por: 'ana' })).rejects.toThrow(
      /não foi possível listar lembretes/,
    );
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).not.toHaveBeenCalled();
  });

  it('registro completo com itens novos cria orçamento novo (não reutiliza)', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const completo = {
      id: 'reg-completo',
      chave: 'dm-1',
      status: 'enviado',
      criadoEm: '2026-12-01T10:00:00.000Z',
      atualizadoEm: '2026-12-01T10:00:00.000Z',
      enviadoPor: 'ana',
      historico: [],
      followups: {
        h24Em: '2026-12-02T10:00:00.000Z',
        h48Em: '2026-12-03T10:00:00.000Z',
      },
      itens: [{ descricao: 'Pastilha', qtd: 1, valorCentavos: 10000 }],
    };
    vi.mocked(registroAtual).mockReturnValue(completo as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: { 'reg-completo': completo },
      config: {},
    } as never);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([]);
    vi.mocked(criarJob).mockImplementation(
      async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never,
    );

    await registrarOrcamentoEnviado({
      slug: 'dm-1',
      por: 'ana',
      itens: [{ descricao: 'Pastilha', qtd: 1, valorCentavos: 10000 }],
    });
    expect(criarRegistroOrcamento).toHaveBeenCalled();
  });

  it('parcial com mesmos itens/valor/veículo não duplica registro', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    const itens = [{ descricao: 'Óleo', qtd: 1, valorCentavos: 5000 }];
    const parcial = {
      id: 'reg-parcial',
      chave: 'dm-1',
      status: 'enviado',
      criadoEm: '2026-12-01T10:00:00.000Z',
      atualizadoEm: '2026-12-01T10:00:00.000Z',
      enviadoPor: 'ana',
      historico: [],
      followups: { h24Em: '2026-12-02T10:00:00.000Z' },
      itens,
      totalCentavos: 5000,
      veiculoId: 'v1',
    };
    vi.mocked(registroAtual).mockReturnValue(parcial as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: { 'reg-parcial': parcial },
      config: {},
    } as never);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([
      {
        id: 'job-h24',
        tipo: 'followup-orcamento',
        chave: 'dm-1',
        slug: 'dm-1',
        estado: 'aguardando_aprovacao',
        payload: { registroId: 'reg-parcial', etapa: 'h24' },
        executarEm: '2026-12-02T10:00:00.000Z',
      },
    ] as never);
    vi.mocked(criarJob).mockImplementation(
      async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never,
    );

    await registrarOrcamentoEnviado({
      slug: 'dm-1',
      por: 'ana',
      itens,
      totalCentavos: 5000,
      veiculoId: 'v1',
    });
    expect(criarRegistroOrcamento).not.toHaveBeenCalled();
    expect(criarJob).toHaveBeenCalledTimes(1);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ registroId: 'reg-parcial', etapa: 'h48' }),
      }),
    );
  });

  it('linha secundária não herda autonomo do slug local da padrão', async () => {
    vi.mocked(readGroupRecords).mockResolvedValue(msgBase as never);
    vi.mocked(registroAtual).mockReturnValue(null);
    vi.mocked(readTriage).mockResolvedValue({
      autonomo: { 'dm-5511999999999': true },
    } as never);
    vi.mocked(criarJob).mockImplementation(
      async (j) => ({ id: `job-${j.payload?.etapa}`, ...j }) as never,
    );

    await registrarOrcamentoEnviado({ slug: 'oficina--dm-5511999999999', por: 'ana' });
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: 'aguardando_aprovacao',
        chave: 'oficina--dm-5511999999999',
        slug: 'dm-5511999999999',
      }),
    );
  });
});
