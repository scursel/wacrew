import { beforeEach, describe, expect, it, vi } from 'vitest';

// Registro com duas linhas ANTES dos imports (DATA_DIR sai do env no import de ./paths):
// é o que faz `oficina--dm-…` resolver como chave da segunda linha.
const linhasFixture = await vi.hoisted(async () => {
  const { mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = await mkdtemp(join(tmpdir(), 'wa-atribuicao-rota-'));
  const data = join(tmp, 'data');
  await mkdir(data, { recursive: true });
  await writeFile(join(data, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  }));
  process.env.WAC_DATA_DIR = data;
  return data;
});
void linhasFixture;

vi.mock('./quem', () => ({ quemAtendeDoPedido: vi.fn(), canonicoGlobal: vi.fn() }));
vi.mock('./acesso', async () => {
  const actual = await vi.importActual<typeof import('./acesso')>('./acesso');
  return { ...actual, atendenteDoPedido: vi.fn() };
});
vi.mock('./identidade', () => ({ slugsExistentes: vi.fn(), contatosDeIdentidade: vi.fn() }));
vi.mock('./usuarios', () => ({ acharUsuario: vi.fn() }));
vi.mock('./departamentos', () => ({ lerDepartamentos: vi.fn(), lerNomeDono: vi.fn().mockResolvedValue('Dono') }));
vi.mock('./atribuicoes', () => ({ DONO: '@dono', registrarComResultado: vi.fn(), atribuirRoundRobinSeLivre: vi.fn(), lerAtribuicoes: vi.fn() }));
vi.mock('./csat-gatilho', () => ({ agendarCsatPosResolver: vi.fn().mockResolvedValue(false) }));
vi.mock('../triage', () => ({ setAutonomo: vi.fn(), setResolved: vi.fn() }));
vi.mock('@/lib/notas-internas', () => ({ adicionarNotaInterna: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../webhooks', () => ({ dispararWebhook: vi.fn(async () => {}) }));
vi.mock('./notificacoes-internas', () => ({ notificarAgente: vi.fn(async () => {}) }));

import { POST } from '../../app/api/atendimento/atribuicao/route';
import { atendenteDoPedido } from './acesso';
import { atribuirRoundRobinSeLivre, lerAtribuicoes, registrarComResultado } from './atribuicoes';
import { agendarCsatPosResolver } from './csat-gatilho';
import { lerDepartamentos } from './departamentos';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { notificarAgente } from './notificacoes-internas';
import { canonicoGlobal, quemAtendeDoPedido } from './quem';
import { acharUsuario } from './usuarios';
import { setAutonomo, setResolved } from '../triage';
import { adicionarNotaInterna } from '@/lib/notas-internas';
import { dispararWebhook } from '../webhooks';

const ATRIB_LIVRE = { departamento: null, origemDepartamento: null, responsavel: null, desde: null } as const;

const telefone = 'dm-5511999999999';
const lid = 'dm-123456789012345';
const pedido = (body: unknown) => new Request('http://localhost/api/atendimento/atribuicao', { method: 'POST', body: JSON.stringify(body) });

describe('rota de atribuição', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(quemAtendeDoPedido).mockResolvedValue({ id: 'ana', nome: 'Ana', papel: 'atendente' });
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([telefone, lid]),
    });
    vi.mocked(slugsExistentes).mockResolvedValue(new Set([telefone, lid]));
    vi.mocked(contatosDeIdentidade).mockResolvedValue({ names: new Map(), ownIds: new Set(), teamIds: new Set(), phones: new Map([['123456789012345', '5511999999999']]), lids: new Set(['123456789012345']), hasSidecar: true });
    vi.mocked(canonicoGlobal).mockResolvedValue(() => telefone);
    vi.mocked(lerDepartamentos).mockResolvedValue([{ id: 'suporte', nome: 'Suporte', descricao: '', membros: [] }]);
    vi.mocked(registrarComResultado).mockResolvedValue({ atribuicao: { ...ATRIB_LIVRE }, aplicou: true, conflito: false });
    vi.mocked(lerAtribuicoes).mockResolvedValue({});
    vi.mocked(agendarCsatPosResolver).mockResolvedValue(false);
  });

  it('resolver aplicado agenda o CSAT com o responsável/departamento de antes (F7)', async () => {
    vi.mocked(lerAtribuicoes).mockResolvedValue({
      [telefone]: { departamento: 'suporte', origemDepartamento: 'manual', responsavel: 'bia', desde: '2026-11-25T10:00:00.000Z' },
    });
    expect((await POST(pedido({ slug: lid, acao: 'resolver' }))).status).toBe(200);
    expect(agendarCsatPosResolver).toHaveBeenCalledWith(expect.objectContaining({
      slug: lid,
      canonico: telefone,
      agente: 'bia',
      departamentoId: 'suporte',
    }));
  });

  it('resolver que não aplicou não agenda CSAT (F7)', async () => {
    vi.mocked(registrarComResultado).mockResolvedValue({
      atribuicao: { departamento: null, origemDepartamento: null, responsavel: null, desde: null },
      aplicou: false,
      conflito: false,
    });
    expect((await POST(pedido({ slug: lid, acao: 'resolver' }))).status).toBe(200);
    expect(agendarCsatPosResolver).not.toHaveBeenCalled();
  });

  it('resolve os dois irmãos e solta a atribuição canônica', async () => {
    const res = await POST(pedido({ slug: lid, acao: 'resolver' }));
    expect(res.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(2);
    expect(setResolved).toHaveBeenCalledWith(telefone, expect.any(String));
    expect(setResolved).toHaveBeenCalledWith(lid, expect.any(String));
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'resolver', por: 'ana' });
  });

  it('assumir atribui no slug canônico e desliga o modo autônomo da IA nos irmãos', async () => {
    const res = await POST(pedido({ slug: lid, acao: 'assumir' }));
    expect(res.status).toBe(200);
    expect(setAutonomo).toHaveBeenCalledTimes(2);
    expect(setAutonomo).toHaveBeenCalledWith(telefone, false);
    expect(setAutonomo).toHaveBeenCalledWith(lid, false);
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'assumir', por: 'ana' });
    expect(dispararWebhook).toHaveBeenCalledWith('conversation.assigned', expect.objectContaining({ responsavel: null }));
  });

  it('assumir conversa já atribuída a outra pessoa é 409 sem desligar o autônomo nem disparar webhook (F8)', async () => {
    vi.mocked(registrarComResultado).mockResolvedValue({
      atribuicao: { departamento: 'suporte', origemDepartamento: 'manual', responsavel: 'bia', desde: '2026-11-25T10:00:00.000Z' },
      aplicou: false,
      conflito: true,
    });
    vi.mocked(acharUsuario).mockResolvedValue({
      login: 'bia', nome: 'Bia Souza', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null,
    } as never);
    const res = await POST(pedido({ slug: lid, acao: 'assumir' }));
    expect(res.status).toBe(409);
    const corpo = await res.clone().json() as { ok: boolean; aplicou: boolean; error: string };
    expect(corpo).toMatchObject({ ok: false, aplicou: false });
    // Nome de exibição, não o login: é o que o aviso ao cliente mostra.
    expect(corpo.error).toBe('Esta conversa já está com Bia Souza.');
    expect(setAutonomo).not.toHaveBeenCalled();
    expect(dispararWebhook).not.toHaveBeenCalled();
  });

  it('assumir conversa que já é minha responde ok sem efeitos colaterais repetidos (F8)', async () => {
    vi.mocked(registrarComResultado).mockResolvedValue({
      atribuicao: { departamento: null, origemDepartamento: null, responsavel: 'ana', desde: '2026-11-25T10:00:00.000Z' },
      aplicou: false,
      conflito: false,
    });
    const res = await POST(pedido({ slug: lid, acao: 'assumir' }));
    expect(res.status).toBe(200);
    expect(setAutonomo).not.toHaveBeenCalled();
    expect(dispararWebhook).not.toHaveBeenCalled();
  });

  it('departamento round-robin delega pela operação serializada, sem ler-e-delegar na rota (F8)', async () => {
    vi.mocked(lerDepartamentos).mockResolvedValue([{ id: 'suporte', nome: 'Suporte', descricao: '', membros: ['ana', 'bia'], roundRobin: true }]);
    vi.mocked(atribuirRoundRobinSeLivre).mockResolvedValue({
      atribuicao: { departamento: 'suporte', origemDepartamento: 'manual', responsavel: 'bia', desde: '2026-11-25T10:00:00.000Z' },
      aplicou: true,
      escolhido: 'bia',
    });
    const res = await POST(pedido({ slug: lid, acao: 'departamento', departamento: 'suporte' }));
    expect(res.status).toBe(200);
    expect(atribuirRoundRobinSeLivre).toHaveBeenCalledWith(telefone, 'ana', 'suporte', ['ana', 'bia'], 'Atribuída automaticamente pelo round-robin de Suporte');
    expect(notificarAgente).toHaveBeenCalledWith(expect.objectContaining({ para: 'bia', tipo: 'delegacao' }));
    // A rota não delega por fora: registrar só grava o departamento, quem delega é a operação serializada.
    expect(vi.mocked(registrarComResultado).mock.calls.filter((c) => (c[1] as { tipo?: string }).tipo === 'delegar')).toEqual([]);
  });

  it('reabrir limpa o corte dos irmãos e registra o evento no slug canônico (item 6)', async () => {
    const res = await POST(pedido({ slug: lid, acao: 'reabrir' }));
    expect(res.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(2);
    expect(setResolved).toHaveBeenCalledWith(telefone, '');
    expect(setResolved).toHaveBeenCalledWith(lid, '');
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'reabrir', por: 'ana' });
  });

  it('valida responsável ativo e departamento antes de delegar', async () => {
    vi.mocked(acharUsuario).mockResolvedValue(null);
    expect((await POST(pedido({ slug: lid, acao: 'delegar', para: 'ausente', resumo: 'x' }))).status).toBe(400);
    expect((await POST(pedido({ slug: lid, acao: 'departamento', departamento: 'inexistente' }))).status).toBe(400);
    expect(registrarComResultado).not.toHaveBeenCalled();
    expect((await POST(pedido({ slug: lid, acao: 'delegar', para: '@dono', departamento: 'suporte', resumo: 'Cliente quer pneu.' }))).status).toBe(200);
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'delegar', por: 'ana', para: '@dono', resumo: 'Cliente quer pneu.', departamento: 'suporte' });
  });

  it('delegar sem resumo exige confirmação explícita (F8)', async () => {
    vi.mocked(acharUsuario).mockResolvedValue({ login: 'bia', nome: 'Bia', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null } as never);
    const semResumo = await POST(pedido({ slug: lid, acao: 'delegar', para: 'bia' }));
    expect(semResumo.status).toBe(400);
    expect(await semResumo.clone().json()).toMatchObject({ error: expect.stringContaining('Delegar sem resumo') });
    expect(registrarComResultado).not.toHaveBeenCalled();

    expect((await POST(pedido({ slug: lid, acao: 'delegar', para: 'bia', confirmadoSemResumo: true }))).status).toBe(200);
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'delegar', por: 'ana', para: 'bia' });
  });

  it('resumo e motivo vão para o evento, a nota interna e a notificação', async () => {
    vi.mocked(acharUsuario).mockResolvedValue({ login: 'bia', nome: 'Bia', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null } as never);
    expect((await POST(pedido({ slug: lid, acao: 'delegar', para: 'bia', resumo: 'Só Oficina.', motivo: 'precisa de pneu' }))).status).toBe(200);
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'delegar', por: 'ana', para: 'bia', resumo: 'Só Oficina.', motivo: 'precisa de pneu' });
    expect(adicionarNotaInterna).toHaveBeenCalledWith(lid, expect.objectContaining({ texto: '[Delegação · precisa de pneu] Só Oficina.' }));
    expect(notificarAgente).toHaveBeenCalledWith(expect.objectContaining({ para: 'bia', texto: 'Delegou conversa (precisa de pneu): Só Oficina.' }));
  });

  it('nota legada vale como resumo da passagem', async () => {
    vi.mocked(acharUsuario).mockResolvedValue({ login: 'bia', nome: 'Bia', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null } as never);
    expect((await POST(pedido({ slug: lid, acao: 'delegar', para: 'bia', nota: 'ver legado' }))).status).toBe(200);
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'delegar', por: 'ana', para: 'bia', resumo: 'ver legado' });
  });

  it('segunda linha: irmãos DM saem da chave completa e o corte vale dos dois lados (auditoria item 2)', async () => {
    const telOf = 'oficina--dm-5511999999999';
    const lidOf = 'oficina--dm-123456789012345';
    vi.mocked(quemAtendeDoPedido).mockResolvedValue({ id: '@dono', nome: 'Dono', papel: 'dono' } as never);
    vi.mocked(slugsExistentes).mockResolvedValue(new Set([telOf, lidOf]));
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([telOf, lidOf]),
    });
    const res = await POST(pedido({ slug: lidOf, acao: 'resolver' }));
    expect(res.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(2);
    expect(setResolved).toHaveBeenCalledWith(telOf, expect.any(String));
    expect(setResolved).toHaveBeenCalledWith(lidOf, expect.any(String));
    const corpo = await res.json() as { chaves?: string[]; confirmadoEmMs?: number };
    expect(corpo.chaves).toEqual(expect.arrayContaining([telOf, lidOf]));
    expect(typeof corpo.confirmadoEmMs).toBe('number');
  });

  it('acesso parcial: atendente só com o telefone não grava nem recebe o irmão LID (auditoria item 2)', async () => {
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([telefone]),
    });
    const res = await POST(pedido({ slug: telefone, acao: 'resolver' }));
    expect(res.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(1);
    expect(setResolved).toHaveBeenCalledWith(telefone, expect.any(String));
    expect(setResolved).not.toHaveBeenCalledWith(lid, expect.any(String));
    const corpo = await res.json() as { chaves?: string[] };
    expect(corpo.chaves).toEqual([telefone]);
  });

  it('acesso parcial inverso: só o LID liberado — resposta não expõe o telefone canônico, mas a gravação interna o usa (auditoria item 2)', async () => {
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([lid]),
    });
    // canonicoGlobal do fixture devolve o telefone (não autorizado para esta conta).
    const res = await POST(pedido({ slug: lid, acao: 'resolver' }));
    expect(res.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(1);
    expect(setResolved).toHaveBeenCalledWith(lid, expect.any(String));
    // A atribuição interna continua no slug canônico global...
    expect(registrarComResultado).toHaveBeenCalledWith(telefone, { tipo: 'resolver', por: 'ana' });
    // ...mas a resposta ao atendente só expõe chaves permitidas.
    const corpo = await res.json() as { canonico?: string; chaves?: string[] };
    expect(corpo.canonico).toBe(lid);
    expect(corpo.chaves).toEqual([lid]);
  });

  it('acesso parcial inverso: reabrir e demais ações também só expõem o LID (auditoria item 2)', async () => {
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([lid]),
    });
    const reabrir = await POST(pedido({ slug: lid, acao: 'reabrir' }));
    expect(reabrir.status).toBe(200);
    expect(setResolved).toHaveBeenCalledTimes(1);
    expect(setResolved).toHaveBeenCalledWith(lid, '');
    expect(await reabrir.json()).toMatchObject({ canonico: lid, chaves: [lid] });

    vi.mocked(setResolved).mockClear();
    const depto = await POST(pedido({ slug: lid, acao: 'departamento', departamento: 'suporte' }));
    expect(depto.status).toBe(200);
    expect(await depto.json()).toMatchObject({ canonico: lid, chaves: [lid] });
  });

  it('acesso parcial inverso: conflito 409 do assumir também não vaza o telefone (auditoria item 2)', async () => {
    vi.mocked(atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([lid]),
    });
    vi.mocked(registrarComResultado).mockResolvedValueOnce({
      atribuicao: { departamento: null, origemDepartamento: null, responsavel: 'bia', desde: null },
      aplicou: false,
      conflito: true,
    });
    vi.mocked(acharUsuario).mockResolvedValue({
      login: 'bia', nome: 'Bia Souza', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null,
    } as never);
    const res = await POST(pedido({ slug: lid, acao: 'assumir' }));
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ canonico: lid, chaves: [lid] });
  });

  it('recusa atendente sem acesso ao chat e slug inválido ou inexistente', async () => {
    expect((await POST(pedido({ slug: '../etc', acao: 'assumir' }))).status).toBe(400);
    expect((await POST(pedido({ slug: 'nao-existe', acao: 'assumir' }))).status).toBe(404);
    vi.mocked(atendenteDoPedido).mockResolvedValueOnce({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([telefone]),
    });
    expect((await POST(pedido({ slug: lid, acao: 'assumir' }))).status).toBe(404);
  });
});
