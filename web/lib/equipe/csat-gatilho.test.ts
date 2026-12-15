import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../contatos-crm', () => ({ obterContatoCrm: vi.fn() }));
vi.mock('../csat', async () => {
  const actual = await vi.importActual<typeof import('../csat')>('../csat');
  return { ...actual, lerEnviosCsat: vi.fn() };
});
vi.mock('../jobs', () => ({ criarJob: vi.fn(), listarJobs: vi.fn(), listarJobsDaLinhaEstrito: vi.fn() }));
vi.mock('../orcamentos', () => ({ lerOrcamentos: vi.fn() }));
vi.mock('../triage', () => ({ readTriage: vi.fn() }));
vi.mock('./departamentos', () => ({ lerConfigDono: vi.fn() }));
vi.mock('./identidade', () => ({
  contatosDeIdentidade: vi.fn(),
  contatosDeIdentidadeDaLinha: vi.fn(),
}));
vi.mock('../paths', async () => {
  const actual = await vi.importActual<typeof import('../paths')>('../paths');
  const linha = (id: string, padrao: boolean) => ({
    id,
    rotulo: id,
    cor: 'accent',
    ultimos4: '',
    controlPort: 4310,
    dataDir: '.',
    authDir: '../auth',
    groupsConfig: '../groups.config.json',
    padrao,
    ativa: true,
  });
  return {
    ...actual,
    registroDeLinhas: vi.fn(() => ({
      versao: 1 as const,
      linhas: [linha('principal', true), linha('oficina', false)],
    })),
  };
});

import { agendarCsatPosResolver } from './csat-gatilho';
import { obterContatoCrm } from '../contatos-crm';
import { lerEnviosCsat } from '../csat';
import { criarJob, listarJobsDaLinhaEstrito } from '../jobs';
import { lerOrcamentos } from '../orcamentos';
import { readTriage } from '../triage';
import { lerConfigDono } from './departamentos';
import { contatosDeIdentidadeDaLinha } from './identidade';

const slug = 'dm-5511999999999';
const entrada = {
  slug,
  canonico: slug,
  chave: slug,
  agente: 'ana',
  departamentoId: 'vendas',
  existentes: new Set([slug]),
};
const triageBase = { snoozedUntil: {}, autonomo: {} };
const contatosBase = {
  names: new Map(),
  ownIds: new Set(),
  teamIds: new Set(),
  phones: new Map([['5511999999999', '5511999999999']]),
  lids: new Set(),
  hasSidecar: true,
};

describe('agendarCsatPosResolver', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lerConfigDono).mockResolvedValue({
      nomeDono: 'Dono',
      assinarMensagens: false,
      csatAtivo: true,
      csatNotaBaixaMax: 2,
    });
    vi.mocked(contatosDeIdentidadeDaLinha).mockResolvedValue(contatosBase as never);
    vi.mocked(lerEnviosCsat).mockResolvedValue([]);
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([]);
    vi.mocked(criarJob).mockResolvedValue({ id: 'job-1' } as never);
    vi.mocked(readTriage).mockResolvedValue(triageBase as never);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: {},
      config: {},
    } as never);
    vi.mocked(obterContatoCrm).mockResolvedValue({
      id: slug,
      nome: 'Cliente',
      telefone: '5511999999999',
      atualizadoEm: '',
      veiculos: [
        {
          id: 'v1',
          placaNormalizada: 'ABC1D23',
          modelo: 'Civic',
          principal: true,
          atualizadoEm: '',
        },
      ],
    } as never);
  });

  it('modo confirmar: cria aguardando aprovação, com veículo e payload', async () => {
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: 'csat',
        estado: 'aguardando_aprovacao',
        jid: '5511999999999@s.whatsapp.net',
        texto: expect.stringContaining('com o seu Civic?'),
        payload: expect.objectContaining({
          telefoneCanonico: '5511999999999',
          agente: 'ana',
          departamentoId: 'vendas',
        }),
      }),
    );
  });

  it('modo autônomo: nasce agendada', async () => {
    vi.mocked(readTriage).mockResolvedValue({
      snoozedUntil: {},
      autonomo: { [slug]: true },
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);
    expect(criarJob).toHaveBeenCalledWith(expect.objectContaining({ estado: 'agendada' }));
  });

  it('opt-in desligado, grupo, adiada, orçamento pendente e dedupe não criam job', async () => {
    vi.mocked(lerConfigDono).mockResolvedValue({
      nomeDono: 'Dono',
      assinarMensagens: false,
      csatAtivo: false,
      csatNotaBaixaMax: 2,
    });
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);

    vi.mocked(lerConfigDono).mockResolvedValue({
      nomeDono: 'Dono',
      assinarMensagens: false,
      csatAtivo: true,
      csatNotaBaixaMax: 2,
    });
    await expect(
      agendarCsatPosResolver({
        ...entrada,
        slug: 'grupo-oficina',
        canonico: 'grupo-oficina',
        chave: 'grupo-oficina',
      }),
    ).resolves.toBe(false);

    vi.mocked(readTriage).mockResolvedValue({
      snoozedUntil: { [slug]: new Date(Date.now() + 3_600_000).toISOString() },
      autonomo: {},
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);
    vi.mocked(readTriage).mockResolvedValue(triageBase as never);

    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: { [slug]: new Date().toISOString() },
      removidos: {},
      visao: {},
      registros: {},
      config: {},
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      config: {},
      registros: {
        r1: {
          id: 'r1',
          chave: slug,
          status: 'enviado',
          criadoEm: new Date().toISOString(),
          atualizadoEm: new Date().toISOString(),
          enviadoPor: 'ana',
          historico: [],
          followups: {},
        },
      },
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      registros: {},
      config: {},
    } as never);

    vi.mocked(lerEnviosCsat).mockResolvedValue([
      {
        telefoneCanonico: '5511999999999',
        chave: slug,
        enviadoEm: new Date().toISOString(),
        jobId: 'j9',
      },
    ]);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);

    expect(criarJob).not.toHaveBeenCalled();
  });

  it('job pendente da mesma linha/telefone não duplica; falha do coletor nunca lança', async () => {
    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([
      {
        id: 'j2',
        tipo: 'csat',
        estado: 'aguardando_aprovacao',
        slug: 'outro',
        chave: 'outro',
        payload: { telefoneCanonico: '5511999999999', linha: 'principal' },
      } as never,
    ]);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);

    vi.mocked(listarJobsDaLinhaEstrito).mockResolvedValue([]);
    vi.mocked(criarJob).mockRejectedValue(new Error('coletor fora'));
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);
  });

  it('marca manual coberta por aprovação/recusa não bloqueia; enviado e pendente bloqueiam', async () => {
    const marcado = '2026-12-01T10:00:00.000Z';
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: { [slug]: marcado },
      removidos: {},
      visao: {},
      config: {},
      registros: {
        r1: {
          id: 'r1',
          chave: slug,
          status: 'aprovado',
          criadoEm: marcado,
          atualizadoEm: '2026-12-01T11:00:00.000Z',
          enviadoPor: 'ana',
          historico: [],
          followups: {},
        },
      },
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);

    vi.mocked(criarJob).mockClear();
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: { [slug]: marcado },
      removidos: {},
      visao: {},
      config: {},
      registros: {
        r1: {
          id: 'r1',
          chave: slug,
          status: 'recusado',
          criadoEm: marcado,
          atualizadoEm: '2026-12-01T11:00:00.000Z',
          enviadoPor: 'ana',
          historico: [],
          followups: {},
        },
      },
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);

    vi.mocked(criarJob).mockClear();
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: { [slug]: marcado },
      removidos: {},
      visao: {},
      config: {},
      registros: {},
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(false);
    expect(criarJob).not.toHaveBeenCalled();
  });

  it('segunda linha: registro enviado na outra chave não bloqueia esta', async () => {
    const outra = 'oficina--dm-5511999999999';
    vi.mocked(lerOrcamentos).mockResolvedValue({
      manual: {},
      removidos: {},
      visao: {},
      config: {},
      registros: {
        r1: {
          id: 'r1',
          chave: outra,
          status: 'enviado',
          criadoEm: new Date().toISOString(),
          atualizadoEm: new Date().toISOString(),
          enviadoPor: 'ana',
          historico: [],
          followups: {},
        },
      },
    } as never);
    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);
  });

  it('DM de linha secundária (slug e canônico compostos) agenda com slug local e linha', async () => {
    const composta = 'oficina--dm-5511999999999';
    await expect(
      agendarCsatPosResolver({
        slug: composta,
        canonico: composta,
        chave: composta,
        agente: 'ana',
        departamentoId: 'vendas',
        existentes: new Set([composta]),
      }),
    ).resolves.toBe(true);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        tipo: 'csat',
        chave: composta,
        slug: 'dm-5511999999999',
        linha: 'oficina',
        jid: '5511999999999@s.whatsapp.net',
        payload: expect.objectContaining({
          telefoneCanonico: '5511999999999',
          linha: 'oficina',
        }),
      }),
    );
    expect(contatosDeIdentidadeDaLinha).toHaveBeenCalledWith('oficina');
    expect(listarJobsDaLinhaEstrito).toHaveBeenCalledWith('oficina');
  });

  it('duas linhas mesmo slug: autonomia só na principal; secundária exige aprovação', async () => {
    const composta = 'oficina--dm-5511999999999';
    vi.mocked(readTriage).mockResolvedValue({
      snoozedUntil: {},
      autonomo: { [slug]: true },
    } as never);

    await expect(agendarCsatPosResolver(entrada)).resolves.toBe(true);
    expect(criarJob).toHaveBeenCalledWith(expect.objectContaining({ estado: 'agendada' }));

    vi.mocked(criarJob).mockClear();
    await expect(
      agendarCsatPosResolver({
        slug: composta,
        canonico: composta,
        chave: composta,
        agente: 'ana',
        departamentoId: 'vendas',
        existentes: new Set([composta, slug]),
      }),
    ).resolves.toBe(true);
    expect(criarJob).toHaveBeenCalledWith(
      expect.objectContaining({
        estado: 'aguardando_aprovacao',
        chave: composta,
        linha: 'oficina',
      }),
    );
  });
});
