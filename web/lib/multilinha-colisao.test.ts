import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CsatColetor } from '../../src/app/csat.js';
import { SlaVigia } from '../../src/app/sla-vigia.js';
import type { JobEnvio } from '../../src/app/jobs.js';

// Item 07: colisão multi-linha consolidada.
// O MESMO slug (`grupo-x` / `dm-5511999999999`) existe na linha principal e na
// linha oficina. Cada módulo tem de isolar as duas conversas — nenhuma chave de
// uma linha pode ser lida, escrita ou resolvida pela outra.

vi.mock('@/lib/equipe/acesso', async () => {
  const actual = await vi.importActual<typeof import('./equipe/acesso')>('./equipe/acesso');
  return {
    ...actual,
    atendenteDoPedido: vi.fn(),
    irmaosLiberados: vi.fn(async (_a: unknown, chave: string) => [chave]),
  };
});
vi.mock('@/lib/agendamento', () => ({
  lerAgendamentos: vi.fn(),
  criarAgendamentoServico: vi.fn(),
}));
vi.mock('@/lib/jobs', () => ({
  listarJobs: vi.fn(),
  aprovarJob: vi.fn(),
  dispensarJob: vi.fn(),
}));
vi.mock('@/lib/orcamentos', () => ({
  lerOrcamentos: vi.fn(),
  marcarOrcamento: vi.fn(),
}));
vi.mock('@/lib/orcamento-servico', () => ({
  registrarOrcamentoEnviado: vi.fn(),
  resumoCompletoOrcamento: vi.fn(async () => ({})),
  transicionarOrcamento: vi.fn(),
}));
vi.mock('@/lib/contatos-crm', () => ({
  lerContatosCrm: vi.fn(),
  salvarVeiculosDoContato: vi.fn(),
}));

const SLUG = 'grupo-x';
const TELEFONE = '5511999999999';
const DM = `dm-${TELEFONE}`;
const CHAVE_OFICINA_GRUPO = `oficina--${SLUG}`;
const CHAVE_OFICINA_DM = `oficina--${DM}`;
const TOKEN = 'wac_teste_colisao';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');
const SEG08_BRT = Date.parse('2026-10-12T11:00:00.000Z'); // segunda 08:00 BRT

let tmp = '';
let data = '';
let oficinaData = '';
let groupsPrincipal = '';
let groupsOficina = '';
let mcpClient: Client | undefined;

const msg = (id: string, texto: string, ts: string, group: string) =>
  `${JSON.stringify({
    id,
    timestamp: ts,
    group,
    groupJid: '120363000000000001@g.us',
    sender: TELEFONE,
    senderName: 'Cliente',
    fromMe: false,
    type: 'text',
    text: texto,
    mediaPath: null,
  })}\n`;

const registroLinhas = () =>
  JSON.stringify({
    versao: 1,
    linhas: [
      {
        id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1111',
        controlPort: 4310, dataDir: '.', authDir: '../auth',
        groupsConfig: '../groups.config.json', padrao: true, ativa: true,
      },
      {
        id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '2222',
        controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina',
        groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true,
      },
    ],
  });

async function chamarMcp(nome: string, args: Record<string, unknown>): Promise<unknown> {
  const r = (await mcpClient!.callTool({ name: nome, arguments: args })) as {
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
  };
  const txt = r.content.find((c) => c.type === 'text')?.text ?? '';
  if (r.isError) throw new Error(`${nome} falhou: ${txt}`);
  try {
    return JSON.parse(txt);
  } catch {
    return txt;
  }
}

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-colisao-'));
  data = join(tmp, 'data');
  oficinaData = join(data, 'linhas', 'oficina');
  groupsPrincipal = join(tmp, 'groups.config.json');
  groupsOficina = join(tmp, 'groups-oficina.config.json');

  await mkdir(join(data, SLUG), { recursive: true });
  await mkdir(join(data, DM), { recursive: true });
  await mkdir(join(oficinaData, SLUG), { recursive: true });
  await mkdir(join(oficinaData, DM), { recursive: true });
  await mkdir(join(oficinaData, 'dm-5511888888888'), { recursive: true });
  await mkdir(join(data, 'dm-5511888888888'), { recursive: true });
  await mkdir(join(data, '.equipe'), { recursive: true });

  await writeFile(join(data, '.linhas.json'), registroLinhas());
  await writeFile(
    groupsPrincipal,
    JSON.stringify([{ id: '111@g.us', name: 'Grupo X', watch: true, slug: SLUG }]),
  );
  await writeFile(
    groupsOficina,
    JSON.stringify([{ id: '222@g.us', name: 'Grupo X', watch: true, slug: SLUG }]),
  );
  await writeFile(
    join(data, 'api-tokens.json'),
    JSON.stringify({ tokens: [{ id: 'tk_rw', nome: 'teste', hash: sha(TOKEN), escopos: ['read', 'write'], criadoEm: '' }] }),
  );

  await writeFile(join(data, SLUG, 'messages.jsonl'), msg('p1', 'oi da principal', '2026-10-08T12:00:00Z', 'Grupo X'));
  await writeFile(join(oficinaData, SLUG, 'messages.jsonl'), msg('o1', 'oi da oficina', '2026-10-08T12:02:00Z', 'Grupo X'));
  await writeFile(join(data, DM, 'messages.jsonl'), msg('pd1', 'dm da principal', '2026-10-08T12:00:00Z', 'Cliente'));
  await writeFile(join(oficinaData, DM, 'messages.jsonl'), msg('od1', 'dm da oficina', '2026-10-08T12:02:00Z', 'Cliente'));
  await writeFile(join(data, 'dm-5511888888888', 'messages.jsonl'), msg('x1', 'outro número', '2026-10-08T12:00:00Z', 'Outro'));
  await writeFile(join(oficinaData, 'dm-5511888888888', 'messages.jsonl'), msg('x2', 'outro número', '2026-10-08T12:00:00Z', 'Outro'));

  process.env.WAC_DATA_DIR = data;
  process.env.WAC_GROUPS_CONFIG = groupsPrincipal;
  process.env.WAC_MCP_REMOTE = '';
  process.env.WAC_MCP_HTTP_PORT = '';
  process.env.WAC_CONTROL_PORT = '9';

  // MCP em processo filho (mesma infra do teste mcp-linha-oficina).
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve('node_modules/tsx/dist/cli.mjs'), resolve('web/mcp/server.ts')],
    env: {
      ...(process.env as Record<string, string>),
      WAC_DATA_DIR: data,
      WAC_GROUPS_CONFIG: groupsPrincipal,
      WAC_MCP_REMOTE: '',
      WAC_MCP_HTTP_PORT: '',
      WAC_CONTROL_PORT: '9',
    },
    stderr: 'ignore',
  });
  mcpClient = new Client({ name: 'teste-colisao', version: '0.0.0' });
  await mcpClient.connect(transport);
}, 120_000);

afterAll(async () => {
  await mcpClient?.close();
  if (tmp) await rm(tmp, { recursive: true, force: true });
});

describe('agendamentos: mesmo slug nas duas linhas', () => {
  let GET: typeof import('../app/api/atendimento/agendamentos/route').GET;
  let POST: typeof import('../app/api/atendimento/agendamentos/route').POST;
  let acesso: typeof import('./equipe/acesso');
  let agendamento: typeof import('./agendamento');

  beforeAll(async () => {
    acesso = await import('./equipe/acesso');
    agendamento = await import('./agendamento');
    ({ GET, POST } = await import('../app/api/atendimento/agendamentos/route'));
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(acesso.atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([DM, CHAVE_OFICINA_DM]),
    } as never);
    vi.mocked(agendamento.lerAgendamentos).mockResolvedValue({
      p: {
        id: 'p', chave: DM, slug: DM, servico: 'principal',
        inicio: '2026-12-22T14:00:00.000Z', estado: 'local', criadoEm: '2026-12-21T14:00:00.000Z', criadoPor: 'b',
      },
      o: {
        id: 'o', chave: CHAVE_OFICINA_DM, slug: CHAVE_OFICINA_DM, servico: 'oficina',
        inicio: '2026-12-22T15:00:00.000Z', estado: 'local', criadoEm: '2026-12-21T15:00:00.000Z', criadoPor: 'b',
      },
    } as never);
    vi.mocked(agendamento.criarAgendamentoServico).mockResolvedValue({
      agendamento: { id: 'novo' }, confirmacaoTexto: 'ok', destinoJid: null,
    } as never);
  });

  it('GET por chave só devolve os agendamentos da linha pedida', async () => {
    const rp = await GET(new Request(`http://localhost/api/atendimento/agendamentos?chave=${DM}`));
    expect(rp.status).toBe(200);
    expect((await rp.json()).agendamentos.map((a: { id: string }) => a.id)).toEqual(['p']);

    const ro = await GET(new Request(`http://localhost/api/atendimento/agendamentos?chave=${CHAVE_OFICINA_DM}`));
    expect(ro.status).toBe(200);
    expect((await ro.json()).agendamentos.map((a: { id: string }) => a.id)).toEqual(['o']);
  });

  it('POST grava a chave completa da linha, não o slug nu', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/agendamentos', {
      method: 'POST',
      body: JSON.stringify({ chave: CHAVE_OFICINA_DM, servico: 'óleo', inicio: '2026-12-22T14:00:00.000Z' }),
    }));
    expect(res.status).toBe(200);
    expect(agendamento.criarAgendamentoServico).toHaveBeenCalledWith(
      expect.objectContaining({ chave: CHAVE_OFICINA_DM, slug: CHAVE_OFICINA_DM }),
    );
  });
});

describe('orçamentos: follow-up com mesmo slug nas duas linhas', () => {
  let POST: typeof import('../app/api/atendimento/orcamentos/route').POST;
  let acesso: typeof import('./equipe/acesso');
  let jobs: typeof import('./jobs');
  let orcamentos: typeof import('./orcamentos');

  beforeAll(async () => {
    acesso = await import('./equipe/acesso');
    jobs = await import('./jobs');
    orcamentos = await import('./orcamentos');
    ({ POST } = await import('../app/api/atendimento/orcamentos/route'));
  });

  const job = (id: string, chave: string, linha?: string, registroId = 'r') => ({
    id, tipo: 'followup-orcamento', chave, slug: DM,
    ...(linha ? { linha } : {}),
    jid: '5511@s.whatsapp.net', texto: 'oi', executarEm: '2026-12-22T12:00:00.000Z',
    estado: 'aguardando_aprovacao', criadoEm: '2026-12-21T12:00:00.000Z', criadoPor: 'x', tentativas: 0,
    payload: { registroId },
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(acesso.atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([DM, CHAVE_OFICINA_DM]),
    } as never);
    vi.mocked(jobs.listarJobs).mockResolvedValue([
      job('jp', DM, undefined, 'rp'),
      job('jo', CHAVE_OFICINA_DM, 'oficina', 'ro'),
    ] as never);
    vi.mocked(orcamentos.lerOrcamentos).mockResolvedValue({
      registros: {
        rp: { id: 'rp', chave: DM },
        ro: { id: 'ro', chave: CHAVE_OFICINA_DM },
      },
    } as never);
    vi.mocked(jobs.aprovarJob).mockResolvedValue({ id: 'x' } as never);
    vi.mocked(jobs.dispensarJob).mockResolvedValue({ id: 'x' } as never);
  });

  it('não aprova job da oficina a partir da conversa da principal com o mesmo slug', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/orcamentos', {
      method: 'POST',
      body: JSON.stringify({ acao: 'followup-aprovar', chave: DM, jobId: 'jo' }),
    }));
    expect(res.status).toBe(404);
    expect(jobs.aprovarJob).not.toHaveBeenCalled();
  });

  it('aprova o job da oficina com a linha da oficina e o da principal na principal', async () => {
    const ro = await POST(new Request('http://localhost/api/atendimento/orcamentos', {
      method: 'POST',
      body: JSON.stringify({ acao: 'followup-aprovar', chave: CHAVE_OFICINA_DM, jobId: 'jo' }),
    }));
    expect(ro.status).toBe(200);
    expect(jobs.aprovarJob).toHaveBeenCalledWith('jo', undefined, 'oficina');

    const rp = await POST(new Request('http://localhost/api/atendimento/orcamentos', {
      method: 'POST',
      body: JSON.stringify({ acao: 'followup-aprovar', chave: DM, jobId: 'jp' }),
    }));
    expect(rp.status).toBe(200);
    expect(jobs.aprovarJob).toHaveBeenCalledWith('jp');
  });
});

describe('veículos: contatos CRM com mesmo slug nas duas linhas', () => {
  let GET: typeof import('../app/api/atendimento/veiculos/route').GET;
  let POST: typeof import('../app/api/atendimento/veiculos/route').POST;
  let acesso: typeof import('./equipe/acesso');
  let crm: typeof import('./contatos-crm');

  beforeAll(async () => {
    acesso = await import('./equipe/acesso');
    crm = await import('./contatos-crm');
    ({ GET, POST } = await import('../app/api/atendimento/veiculos/route'));
  });

  const contato = (id: string, marca: string) => ({
    id, nome: `Cliente ${id}`, telefone: '',
    veiculos: [{ id: `v-${id}`, marca, modelo: 'Uno', principal: true }],
    atualizadoEm: '2026-12-21T12:00:00.000Z',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(acesso.atendenteDoPedido).mockResolvedValue({
      usuario: { login: 'ana', nome: 'Ana', senha: 'h', ativo: true, chats: [], versao: 1, criadoEm: '', ultimoAcesso: null },
      chats: new Set([DM, CHAVE_OFICINA_DM]),
    } as never);
    vi.mocked(crm.lerContatosCrm).mockResolvedValue({
      [DM]: contato(DM, 'Fiat'),
      [CHAVE_OFICINA_DM]: contato(CHAVE_OFICINA_DM, 'VW'),
    } as never);
    vi.mocked(crm.salvarVeiculosDoContato).mockImplementation(async (entrada) => ({
      ...contato(entrada.id, 'Gol'),
      id: entrada.id,
    }) as never);
  });

  it('GET separa o veículo da principal e o da oficina pelo mesmo slug', async () => {
    const rp = await GET(new Request(`http://localhost/api/atendimento/veiculos?chave=${DM}`));
    expect(rp.status).toBe(200);
    expect((await rp.json()).veiculos[0].marca).toBe('Fiat');

    const ro = await GET(new Request(`http://localhost/api/atendimento/veiculos?chave=${CHAVE_OFICINA_DM}`));
    expect(ro.status).toBe(200);
    expect((await ro.json()).veiculos[0].marca).toBe('VW');
  });

  it('POST da oficina grava só no contato da oficina', async () => {
    const res = await POST(new Request('http://localhost/api/atendimento/veiculos', {
      method: 'POST',
      body: JSON.stringify({ chave: CHAVE_OFICINA_DM, veiculos: [{ marca: 'Gol', modelo: 'G1' }] }),
    }));
    expect(res.status).toBe(200);
    const chamada = vi.mocked(crm.salvarVeiculosDoContato).mock.calls[0]?.[0];
    expect(chamada?.id).toBe(CHAVE_OFICINA_DM);
    expect(chamada?.ids).toEqual([CHAVE_OFICINA_DM]);
  });
});

describe('SlaVigia: mesma DM nas duas linhas', () => {
  const escreverExpediente = async (dir: string) => {
    await writeFile(
      join(dir, 'expediente.json'),
      JSON.stringify({
        ativo: true,
        timezone: 'America/Sao_Paulo',
        dias: {
          seg: ['08:00', '18:00'], ter: ['08:00', '18:00'], qua: ['08:00', '18:00'],
          qui: ['08:00', '18:00'], sex: ['08:00', '18:00'],
        },
        recado_dentro: '',
        recado_fora: '',
      }),
    );
  };

  it('mute/resolução da DM na principal não silencia a mesma DM na oficina', async () => {
    const raizSla = await mkdtemp(join(tmpdir(), 'wac-colisao-sla-'));
    try {
      const principalDir = join(raizSla, 'linha');
      const oficinaDir = join(principalDir, 'oficina');
      const painelDir = join(raizSla, 'painel');
      await mkdir(join(principalDir, DM), { recursive: true });
      await mkdir(join(oficinaDir, DM), { recursive: true });
      await mkdir(join(painelDir, '.equipe'), { recursive: true });
      await escreverExpediente(principalDir);
      await escreverExpediente(oficinaDir);
      const mensagem = (id: string, texto: string) =>
        JSON.stringify({
          id, group: texto, senderName: 'João', fromMe: false,
          timestamp: new Date(SEG08_BRT).toISOString(), text: texto, type: 'text',
        }) + '\n';
      await writeFile(join(principalDir, DM, 'messages.jsonl'), mensagem('p1', 'principal'));
      await writeFile(join(oficinaDir, DM, 'messages.jsonl'), mensagem('o1', 'oficina'));
      await writeFile(join(painelDir, '.triage.json'), '{}');
      await writeFile(
        join(painelDir, '.equipe', 'departamentos.json'),
        JSON.stringify([
          { id: 'vendas', nome: 'Vendas', descricao: '', membros: ['ana'], metaPrimeiraRespostaMin: 100 },
          { id: 'oficina', nome: 'Oficina', descricao: '', membros: ['bia'], metaPrimeiraRespostaMin: 100 },
        ]),
      );
      await writeFile(
        join(painelDir, '.equipe', 'atribuicoes.json'),
        JSON.stringify({
          [DM]: { departamento: 'vendas', responsavel: 'ana' },
          [CHAVE_OFICINA_DM]: { departamento: 'oficina', responsavel: 'bia' },
        }),
      );
      // Resolução da principal pelo slug nu não pode silenciar a oficina.
      await writeFile(
        join(painelDir, '.triage.json'),
        JSON.stringify({ resolved: { [DM]: new Date(SEG08_BRT + 999 * 60_000).toISOString() } }),
      );
      const agora = SEG08_BRT + 120 * 60_000;
      const principal = new SlaVigia({
        dataDir: principalDir, linhaId: 'principal',
        triageFile: join(painelDir, '.triage.json'), donoLogin: 'dono', agora: () => agora,
      });
      const oficina = new SlaVigia({
        dataDir: oficinaDir, linhaId: 'oficina',
        triageFile: join(painelDir, '.triage.json'), donoLogin: 'dono', agora: () => agora,
      });

      expect(await principal.tickNow('manual')).toMatchObject({ alertas: 0 });
      expect(await oficina.tickNow('manual')).toMatchObject({ alertas: 1 });

      const notas = (await readFile(join(painelDir, '.equipe', 'notificacoes.jsonl'), 'utf8'))
        .split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(notas).toHaveLength(1);
      expect(notas[0]).toMatchObject({ para: 'bia', tipo: 'sla' });
    } finally {
      await rm(raizSla, { recursive: true, force: true });
    }
  });
});

describe('CsatColetor: mesma DM nas duas linhas', () => {
  const jobCsat = (id: string, chave: string, linha: string): JobEnvio => ({
    id, tipo: 'csat', chave, slug: DM,
    jid: `${TELEFONE}@s.whatsapp.net`,
    texto: 'Como foi o atendimento?',
    executarEm: new Date(SEG08_BRT).toISOString(),
    estado: 'agendada',
    criadoEm: new Date(SEG08_BRT - 60_000).toISOString(),
    criadoPor: 'ana',
    tentativas: 0,
    payload: { telefoneCanonico: TELEFONE, agente: 'ana', departamentoId: linha, linha },
  });

  it('resposta da DM numa linha não casa com o envio da outra linha', async () => {
    const raizCsat = await mkdtemp(join(tmpdir(), 'wac-colisao-csat-'));
    try {
      const triageFile = join(raizCsat, '.triage.json');
      const agora = SEG08_BRT;
      const principal = new CsatColetor({ dataDir: raizCsat, linhaId: 'principal', triageFile, agora: () => agora });
      const oficina = new CsatColetor({ dataDir: raizCsat, linhaId: 'oficina', triageFile, agora: () => agora });

      await principal.antesDeEnviar(jobCsat('j-principal', DM, 'principal'));
      await oficina.antesDeEnviar(jobCsat('j-oficina', CHAVE_OFICINA_DM, 'oficina'));

      // Oficina responde primeiro: só o envio da oficina é marcado.
      await expect(oficina.aoMensagemRecebida({ slug: DM, texto: '2' })).resolves.toBe(true);
      const lidas = (await readFile(join(raizCsat, '.csat.jsonl'), 'utf8'))
        .split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(lidas).toHaveLength(1);
      expect(lidas[0]).toMatchObject({ chave: CHAVE_OFICINA_DM, linha: 'oficina', nota: 2 });

      // Principal ainda está aberta e registra a própria resposta.
      await expect(principal.aoMensagemRecebida({ slug: DM, texto: '4' })).resolves.toBe(true);
      const depois = (await readFile(join(raizCsat, '.csat.jsonl'), 'utf8'))
        .split('\n').filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(depois).toHaveLength(2);
      expect(depois.map((r) => r.chave).sort()).toEqual([DM, CHAVE_OFICINA_DM].sort());
    } finally {
      await rm(raizCsat, { recursive: true, force: true });
    }
  });
});

describe('MCP: mesmo slug de grupo e mesma DM nas duas linhas', () => {
  it('anotar/ler_notas/marcar_resolvido com linha=oficina usam a chave composta sem tocar a principal', async () => {
    await chamarMcp('anotar', { grupo: SLUG, linha: 'oficina', nota: 'nota grupo oficina' });
    await chamarMcp('anotar', { grupo: SLUG, nota: 'nota grupo principal' });
    await chamarMcp('anotar', { grupo: DM, linha: 'oficina', nota: 'nota dm oficina' });
    await chamarMcp('anotar', { grupo: DM, nota: 'nota dm principal' });

    const nOfGrupo = (await chamarMcp('ler_notas', { grupo: SLUG, linha: 'oficina' })) as { nota: string | null };
    const nPrGrupo = (await chamarMcp('ler_notas', { grupo: SLUG })) as { nota: string | null };
    expect(nOfGrupo.nota).toBe('nota grupo oficina');
    expect(nPrGrupo.nota).toBe('nota grupo principal');

    const nOfDm = (await chamarMcp('ler_notas', { grupo: DM, linha: 'oficina' })) as { nota: string | null };
    const nPrDm = (await chamarMcp('ler_notas', { grupo: DM })) as { nota: string | null };
    expect(nOfDm.nota).toBe('nota dm oficina');
    expect(nPrDm.nota).toBe('nota dm principal');

    const ate = '2026-12-21T12:00:00.000Z';
    await chamarMcp('marcar_resolvido', { grupo: DM, linha: 'oficina', ate });

    const triage = JSON.parse(await readFile(join(data, '.triage.json'), 'utf8')) as {
      notes: Record<string, string>;
      resolved: Record<string, string>;
    };
    expect(triage.notes[CHAVE_OFICINA_GRUPO]).toBe('nota grupo oficina');
    expect(triage.notes[SLUG]).toBe('nota grupo principal');
    expect(triage.notes[CHAVE_OFICINA_DM]).toBe('nota dm oficina');
    expect(triage.notes[DM]).toBe('nota dm principal');
    expect(triage.resolved[CHAVE_OFICINA_DM]).toBe(ate);
    expect(triage.resolved[DM]).toBeUndefined();
  }, 60_000);
});

describe('API v1 /chats: mesma DM e mesmo grupo nas duas linhas', () => {
  type Handler = (req: Request) => Promise<Response>;
  let GET: Handler;

  const req = (caminho: string) =>
    new Request(`https://x/api/v1${caminho}`, {
      headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    });

  beforeAll(async () => {
    const lista = await import('../app/api/v1/chats/route');
    GET = lista.GET as unknown as Handler;
  });

  it('lista as duas linhas com chaves distintas e filtra por ?linha=', async () => {
    const res = await GET(req('/chats'));
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: Array<Record<string, unknown>> };

    const dms = data.filter((g) => g.slug === DM);
    expect(dms.map((g) => g.linha).sort()).toEqual(['oficina', 'principal']);
    expect(dms.map((g) => g.chave).sort()).toEqual([DM, CHAVE_OFICINA_DM].sort());

    const grupos = data.filter((g) => g.slug === SLUG);
    expect(grupos.map((g) => g.chave).sort()).toEqual([SLUG, CHAVE_OFICINA_GRUPO].sort());

    const of = await GET(req('/chats?linha=oficina'));
    expect(of.status).toBe(200);
    const { data: soOficina } = (await of.json()) as { data: Array<Record<string, unknown>> };
    expect(soOficina.length).toBeGreaterThan(0);
    expect(soOficina.every((g) => g.linha === 'oficina')).toBe(true);
    expect(soOficina.map((g) => g.chave)).toContain(CHAVE_OFICINA_DM);
  });
});
