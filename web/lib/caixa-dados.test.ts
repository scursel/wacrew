import { createHash } from 'node:crypto';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GroupSummary } from './data';
import type { ContextoAtribuicao } from './caixa-dados';
import type { TriageState } from './triage';
import { montarFila } from './caixa';

// A espera vem do inbox e a classificação da IA; os dois são controlados pelo teste.
const { buildInbox, classificarPendentes, irmaos } = vi.hoisted(() => ({
  // DM partida que o teste liga (lado → slug canônico); o resto é o próprio slug.
  irmaos: new Map<string, string>(),
  buildInbox: vi.fn(async (_opts?: unknown): Promise<unknown[]> => []),
  // Nunca resolve: se a fila esperasse a IA, o teste travaria.
  classificarPendentes: vi.fn((_pendentes: unknown[]): Promise<void> => new Promise(() => {})),
}));
vi.mock('./inbox', () => ({ buildInbox }));
vi.mock('@/lib/equipe/classificar-departamento', () => ({ classificarPendentes }));
vi.mock('@/lib/equipe/quem', () => ({
  canonicoGlobal: async () => (slug: string) => irmaos.get(slug) ?? slug,
  quemNoPainel: async () => ({ papel: 'atendente', login: 'gerente', admin: true }),
}));

const esperaFake = (slug: string, groupName: string) => ({
  slug,
  groupName,
  reason: 'client-waiting',
  who: 'Carla',
  preview: 'oi',
  waitingSince: '2026-11-25T09:00:00.000Z',
});

// O registro de entregas e o despacho moram em DATA_DIR (resolvido no import de ./paths).
// `DONO` é o de `@/lib/equipe/atribuicoes`; não importo aqui porque esse módulo também lê DATA_DIR no import.
const DONO = '@dono';
let tmp: string;
let mod: typeof import('./caixa-dados');

const evento = (slug: string, ts: string, estado = 'entregando') =>
  `${JSON.stringify({ ts, ticket: `t-${slug}-${ts}`, slug, estado, motivo: null, enviados: 0, total: 2, iniciadoEm: ts })}\n`;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-caixa-'));
  await mkdir(join(tmp, 'data', 'despacho'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  // Porta sem ninguém: a fila de envio "fora do ar" não pode quebrar a Caixa.
  process.env.WAC_CONTROL_PORT = '9';
  mod = await import('./caixa-dados');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('eventosDaConversa', () => {
  it('sem registro, nada', async () => {
    expect(await mod.eventosDaConversa('g')).toEqual([]);
  });

  it('só os eventos da conversa, a partir do instante pedido, e acompanha o registro crescer', async () => {
    const arq = join(tmp, 'data', '.entregas.jsonl');
    await writeFile(arq, evento('g', '2026-10-07T10:00:00Z') + evento('outra', '2026-10-07T10:01:00Z') + '{linha cortada');
    expect((await mod.eventosDaConversa('g')).map((e) => e.ts)).toEqual(['2026-10-07T10:00:00Z']);
    await appendFile(arq, `\n${evento('g', '2026-10-07T12:00:00Z', 'entregue')}`);
    const depois = await mod.eventosDaConversa('g', '2026-10-07T11:00:00Z');
    expect(depois).toEqual([
      {
        ts: '2026-10-07T12:00:00Z',
        ticket: 't-g-2026-10-07T12:00:00Z',
        slug: 'g',
        estado: 'entregue',
        motivo: null,
        enviados: 0,
        total: 2,
        iniciadoEm: '2026-10-07T12:00:00Z',
      },
    ]);
  });
});

describe('iaDaCaixa', () => {
  it('coletor fora do ar dá fila vazia', async () => {
    expect(await mod.iaDaCaixa()).toEqual({
      entregas: [],
      aguardandoOk: [],
    });
  });
});

const grupo = (slug: string, name = slug): GroupSummary => ({
  slug,
  name,
  messageCount: 0,
  lastTimestamp: null,
  avatarPath: null,
  lastPreview: null,
  unread: 0,
});

const ATRIBUICAO_IA = { departamento: 'suporte', origemDepartamento: 'ia', responsavel: 'ana', desde: '2026-11-25T10:00:00.000Z' } as const;
const DEPARTAMENTOS = [
  { id: 'suporte', nome: 'Suporte', descricao: '', membros: ['ana'] },
  { id: 'financeiro', nome: 'Financeiro', descricao: '', membros: ['bia'] },
];

describe('paraConversa: atribuição em nomes', () => {
  const ctx: ContextoAtribuicao = {
    atribuicoes: {
      'grupo-a': ATRIBUICAO_IA,
      'grupo-b': { departamento: 'financeiro', origemDepartamento: 'manual', responsavel: DONO, desde: '2026-11-25T10:00:00.000Z' },
      'grupo-c': { departamento: 'apagado', origemDepartamento: 'ia', responsavel: 'sumiu', desde: '2026-11-25T10:00:00.000Z' },
    },
    departamentos: DEPARTAMENTOS,
    nomeDono: 'Operador',
    nomeDe: new Map([['ana', 'Ana Souza']]),
  };

  it('atribuição da IA sai com o nome da conta, o nome do departamento e a sugestão', () => {
    expect(mod.paraConversa(grupo('grupo-a', 'Grupo A'), ctx)).toMatchObject({
      slug: 'grupo-a',
      nome: 'Grupo A',
      responsavel: 'ana',
      responsavelNome: 'Ana Souza',
      departamento: 'suporte',
      departamentoNome: 'Suporte',
      departamentoSugerido: true,
    });
  });

  it('dono responsável sai com o nome do dono; escolha manual não é sugestão', () => {
    expect(mod.paraConversa(grupo('grupo-b'), ctx)).toMatchObject({
      responsavel: DONO,
      responsavelNome: 'Operador',
      departamentoNome: 'Financeiro',
      departamentoSugerido: false,
    });
  });

  it('departamento apagado vira nenhum; responsável sem conta aparece pelo login', () => {
    expect(mod.paraConversa(grupo('grupo-c'), ctx)).toMatchObject({
      departamento: null,
      departamentoNome: null,
      departamentoSugerido: false,
      responsavel: 'sumiu',
      responsavelNome: 'sumiu',
    });
  });

  it('sem atribuição, tudo vazio; a chave é o slug canônico (DM partida usa a atribuição do irmão)', () => {
    expect(mod.paraConversa(grupo('grupo-x'), ctx)).toMatchObject({
      departamento: null,
      departamentoNome: null,
      departamentoSugerido: false,
      responsavel: null,
      responsavelNome: null,
    });
    expect(mod.paraConversa(grupo('dm-lid'), ctx, 'grupo-a')).toMatchObject({ slug: 'dm-lid', responsavelNome: 'Ana Souza' });
  });
});

describe('paraConversa: status explícito e corte resolved combinam (F6)', () => {
  const ctxVazio: ContextoAtribuicao = { atribuicoes: {}, departamentos: [], nomeDono: 'Operador', nomeDe: new Map() };
  const AGORA = Date.parse('2026-11-25T13:00:00.000Z');
  const triageDe = (extra: Partial<TriageState>): TriageState => ({
    resolved: {}, status: {}, snoozedUntil: {}, markedUnread: {}, muted: {}, notes: {}, lastSeen: {},
    copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {},
    latenciaMaxima: {}, sinaisIgnorados: {}, ...extra, etiquetasPadrao: extra.etiquetasPadrao ?? [],
  });
  const conversa = (slug: string, ultima: string, triage: TriageState) =>
    mod.paraConversa({ ...grupo(slug), lastTimestamp: ultima }, ctxVazio, slug, triage, AGORA);

  it('pendente explícito vence o corte antigo (estado gravado pelo caminho do status)', () => {
    const t = triageDe({ status: { 'grupo-p': 'pendente' }, resolved: { 'grupo-p': '2026-11-25T10:00:00.000Z' } });
    expect(conversa('grupo-p', '2026-11-25T09:00:00.000Z', t).status).toBe('pendente');
  });

  it('aberta explícita vence o corte antigo', () => {
    const t = triageDe({ status: { 'grupo-a2': 'aberta' }, resolved: { 'grupo-a2': '2026-11-25T10:00:00.000Z' } });
    expect(conversa('grupo-a2', '2026-11-25T09:00:00.000Z', t).status).toBe('aberta');
  });

  it('resolvida com o corte depois da última mensagem continua resolvida', () => {
    const t = triageDe({ status: { 'grupo-r': 'resolvida' }, resolved: { 'grupo-r': '2026-11-25T12:00:00.000Z' } });
    expect(conversa('grupo-r', '2026-11-25T11:00:00.000Z', t).status).toBe('resolvida');
  });

  it('mensagem nova depois do corte reabre, mesmo com status resolvida gravado', () => {
    const t = triageDe({ status: { 'grupo-r2': 'resolvida' }, resolved: { 'grupo-r2': '2026-11-25T10:00:00.000Z' } });
    expect(conversa('grupo-r2', '2026-11-25T11:00:00.000Z', t).status).toBe('aberta');
  });
});

describe('fila com as atribuições gravadas em .equipe', () => {
  const eq = () => join(tmp, 'data', '.equipe');

  it('oferece para delegar só id e nome das outras contas ativas, incluindo o dono para a equipe', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(join(eq(), 'usuarios.json'), JSON.stringify(['ana', 'bia', 'inativa'].map((login) => ({
      login, nome: login.toUpperCase(), senha: 'privada', ativo: login !== 'inativa', versao: 1, chats: [], criadoEm: '',
    }))));
    const ctx = await mod.contextoAtribuicao();
    expect(mod.destinosDelegacao(ctx, DONO)).toEqual([{ id: 'ana', nome: 'ANA' }, { id: 'bia', nome: 'BIA' }]);
    expect(mod.destinosDelegacao(ctx, 'bia')).toEqual([{ id: 'ana', nome: 'ANA' }, { id: DONO, nome: ctx.nomeDono }]);
  });

  it('filaDaEquipe: nomes das contas, departamentos da pessoa e a atribuição no slug canônico', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(
      join(eq(), 'usuarios.json'),
      JSON.stringify([
        { login: 'ana', nome: 'Ana Souza', senha: 'scrypt$x$y', ativo: true, versao: 1, chats: [], criadoEm: '2026-10-06T12:00:00.000Z', ultimoAcesso: null },
        { login: 'bia', nome: 'Bia Lima', senha: 'scrypt$x$y', ativo: true, versao: 1, chats: [], criadoEm: '2026-10-06T12:00:00.000Z', ultimoAcesso: null },
      ]),
    );
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify(DEPARTAMENTOS));
    await writeFile(join(eq(), 'atribuicoes.json'), JSON.stringify({ 'dm-tel': ATRIBUICAO_IA }));
    const canonicoDe = (slug: string) => (slug === 'dm-lid' ? 'dm-tel' : slug);

    const f = await mod.filaDaEquipe(
      new Set(),
      canonicoDe,
      [
        { ...grupo('dm-tel'), lastPreview: 'Você: já separei', lastAuthor: { fromMe: true, ator: 'painel', usuario: 'ana' } },
        { ...grupo('dm-lid'), lastPreview: 'Você: já separei', lastAuthor: { fromMe: true, ator: 'painel', usuario: 'bia' } },
      ],
      'ana',
    );

    expect(f.eu).toBe('ana');
    // A autoria da prévia é por leitor: "Você" só no próprio envio; o da colega vem com o nome dela.
    expect(f.conversas[0]?.previa).toBe('Você: já separei');
    expect(f.conversas[1]?.previa).toBe('Bia Lima: já separei');
    expect(f.departamentos).toEqual([
      { id: 'suporte', nome: 'Suporte' },
      { id: 'financeiro', nome: 'Financeiro' },
    ]);
    expect(f.meusDepartamentos).toEqual(['suporte']);
    expect(f.conversas.map((c) => [c.slug, c.responsavelNome, c.departamentoNome, c.departamentoSugerido])).toEqual([
      ['dm-tel', 'Ana Souza', 'Suporte', true],
      ['dm-lid', 'Ana Souza', 'Suporte', true],
    ]);
  });

  it('filaDoDono: eu é o dono e os departamentos são todos dele', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify(DEPARTAMENTOS));
    const f = await mod.filaDoDono();
    expect(f.eu).toBe(DONO);
    expect(f.meusDepartamentos).toEqual(['suporte', 'financeiro']);
    expect(f.departamentos).toHaveLength(2);
  });

  it('filaDaEquipe: a prévia aplica a autoria de quem olha (Você, nome da colega, Loja)', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(
      join(eq(), 'usuarios.json'),
      JSON.stringify([
        { login: 'ana', nome: 'Ana Souza', senha: 'x', ativo: true, versao: 1, chats: [], criadoEm: '' },
        { login: 'bia', nome: 'Bia Lima', senha: 'x', ativo: true, versao: 1, chats: [], criadoEm: '' },
      ]),
    );
    const comAutor = (slug: string, lastAuthor: GroupSummary['lastAuthor']) =>
      ({ ...grupo(slug), lastPreview: 'Você: texto', lastAuthor }) as GroupSummary;
    const f = await mod.filaDaEquipe(
      new Set(),
      (s) => s,
      [
        comAutor('dm-propria', { fromMe: true, ator: 'painel', usuario: 'ana' }),
        { ...comAutor('dm-colega', { fromMe: true, ator: 'painel', usuario: 'bia' }), name: 'Bia Lima' },
        comAutor('dm-celular', { fromMe: true, origem: 'celular' }),
        comAutor('dm-sem-carimbo', null),
        { ...grupo('dm-recebida'), name: 'Bia Lima', lastPreview: 'Bia Lima: oi', lastAuthor: null },
      ],
      'ana',
    );
    expect(f.conversas.map((c) => c.previa)).toEqual([
      'Você: texto',
      'Bia Lima: texto',
      'Loja: texto',
      // Sem carimbo (resumo montado à mão, legado): a prévia fica como veio.
      'Você: texto',
      'Bia Lima: oi',
    ]);
    const linhas = montarFila(f, { vista: 'todas' }).secoes.flatMap((s) => s.linhas);
    expect(linhas.find((l) => l.slug === 'dm-colega')?.previa?.de).toBe('Bia Lima');
    expect(linhas.find((l) => l.slug === 'dm-recebida')?.previa).toEqual({ de: null, texto: 'oi' });
  });

  it('filaDoDono: a prévia aplica a autoria de quem olha — dono vê Você só no próprio; administrador vê os nomes', async () => {
    vi.stubEnv('PANEL_USER', 'operador');
    try {
      await mkdir(eq(), { recursive: true });
      await writeFile(
        join(eq(), 'usuarios.json'),
        JSON.stringify([
          { login: 'bia', nome: 'Bia Lima', senha: 'x', ativo: true, versao: 1, chats: [], criadoEm: '' },
          { login: 'gerente', nome: 'Carlos Gerente', senha: 'x', ativo: true, versao: 1, chats: [], criadoEm: '' },
        ]),
      );
      await writeFile(join(eq(), 'config.json'), JSON.stringify({ nomeDono: 'Marcos' }));
      const raiz = join(tmp, 'data');
      const msgPainel = (slug: string, usuario: string, texto: string) =>
        `${JSON.stringify({
          id: `m-${slug}`,
          groupJid: `${slug.slice(3)}@s.whatsapp.net`,
          group: slug,
          sender: '5511000000000@s.whatsapp.net',
          senderName: 'Você',
          fromMe: true,
          ator: 'painel',
          usuario,
          timestamp: '2026-12-15T12:00:00.000Z',
          type: 'text',
          text: texto,
        })}\n`;
      for (const [slug, usuario, texto] of [
        ['dm-5511999990001', 'operador', 'do dono'],
        ['dm-5511999990002', 'bia', 'da bia'],
        ['dm-5511999990003', 'gerente', 'do gerente'],
      ] as const) {
        await mkdir(join(raiz, slug), { recursive: true });
        await writeFile(join(raiz, slug, 'messages.jsonl'), msgPainel(slug, usuario, texto));
      }
      const previa = (f: Awaited<ReturnType<typeof mod.filaDoDono>>, slug: string) =>
        f.conversas.find((c) => c.slug === slug)?.previa;

      const dono = await mod.filaDoDono();
      expect(previa(dono, 'dm-5511999990001')).toBe('Você: do dono');
      expect(previa(dono, 'dm-5511999990002')).toBe('Bia Lima: da bia');
      expect(previa(dono, 'dm-5511999990003')).toBe('Carlos Gerente: do gerente');

      const admin = await mod.filaDoDono('gerente');
      expect(previa(admin, 'dm-5511999990001')).toBe('Marcos: do dono');
      expect(previa(admin, 'dm-5511999990002')).toBe('Bia Lima: da bia');
      expect(previa(admin, 'dm-5511999990003')).toBe('Você: do gerente');

      const { GET } = await import('../app/api/caixa/fila/route');
      const atualizada = await (await GET()).json();
      expect(atualizada.eu).toBe('gerente');
      expect(previa(atualizada, 'dm-5511999990001')).toBe('Marcos: do dono');
      expect(previa(atualizada, 'dm-5511999990003')).toBe('Você: do gerente');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe('classificação da IA e espera de DM partida', () => {
  const eq = () => join(tmp, 'data', '.equipe');

  it('filaDaEquipe e filaDoDono só leem: não disparam a classificação nem tocam os arquivos de atribuição', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(join(eq(), 'atribuicoes.json'), JSON.stringify({ 'grupo-a': ATRIBUICAO_IA }));
    await writeFile(join(eq(), 'atribuicoes.jsonl'), `${JSON.stringify({ ts: '2026-11-25T10:00:00.000Z', slug: 'grupo-a', tipo: 'sugestao', departamento: 'suporte' })}\n`);
    const hash = async (f: string) => createHash('sha256').update(await readFile(join(eq(), f))).digest('hex');
    const antes = { json: await hash('atribuicoes.json'), jsonl: await hash('atribuicoes.jsonl') };
    classificarPendentes.mockClear();

    buildInbox.mockResolvedValueOnce([esperaFake('grupo-a', 'Grupo A')]);
    const fEq = await mod.filaDaEquipe(new Set(['grupo-a']), (s) => s, [grupo('grupo-a')], 'ana');
    buildInbox.mockResolvedValueOnce([esperaFake('grupo-b', 'Grupo B')]);
    const fDono = await mod.filaDoDono();

    expect(fEq.esperando.map((e) => e.slug)).toEqual(['grupo-a']);
    expect(fDono.esperando.map((e) => e.slug)).toEqual(['grupo-b']);
    expect(classificarPendentes).not.toHaveBeenCalled();
    expect({ json: await hash('atribuicoes.json'), jsonl: await hash('atribuicoes.jsonl') }).toEqual(antes);
  });

  it('classificarEsperandoDoDono monta a espera canônica e classifica pelo caminho explícito', async () => {
    irmaos.set('dm-lid', 'dm-tel');
    buildInbox.mockResolvedValueOnce([esperaFake('dm-lid', 'Carla')]);
    classificarPendentes.mockResolvedValueOnce(undefined);
    await mod.classificarEsperandoDoDono();
    irmaos.clear();
    expect(buildInbox).toHaveBeenLastCalledWith({ priorizarNovas: true });
    expect(classificarPendentes).toHaveBeenLastCalledWith([{ slug: 'dm-tel', desde: expect.any(String) }]);
  });

  it('classificarEsperandoDaEquipe classifica a espera dos chats liberados, já canônica', async () => {
    buildInbox.mockResolvedValueOnce([esperaFake('grupo-a', 'Grupo A')]);
    classificarPendentes.mockResolvedValueOnce(undefined);
    await mod.classificarEsperandoDaEquipe(new Set(['grupo-a']), (s) => s);
    expect(buildInbox).toHaveBeenLastCalledWith({
      slugs: new Set(['grupo-a']),
      ignorarSilenciados: true,
      canonicoDe: expect.any(Function),
      priorizarNovas: true,
    });
    expect(classificarPendentes).toHaveBeenLastCalledWith([{ slug: 'grupo-a', desde: expect.any(String) }]);
  });

  it('a espera de DM partida acha a atribuição pelo slug canônico, mesmo sem a conversa canônica na lista', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(
      join(eq(), 'usuarios.json'),
      JSON.stringify([{ login: 'ana', nome: 'Ana Souza', senha: 'scrypt$x$y', ativo: true, versao: 1, chats: [], criadoEm: '2026-10-06T12:00:00.000Z', ultimoAcesso: null }]),
    );
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify(DEPARTAMENTOS));
    await writeFile(join(eq(), 'atribuicoes.json'), JSON.stringify({ 'dm-tel': ATRIBUICAO_IA }));
    // A lista só tem o LID; a espera e a atribuição estão no telefone (slug canônico).
    const canonicoDe = (slug: string) => (slug === 'dm-lid' ? 'dm-tel' : slug);
    buildInbox.mockResolvedValueOnce([esperaFake('dm-tel', 'Carla')]);

    const f = await mod.filaDaEquipe(new Set(['dm-tel']), canonicoDe, [grupo('dm-lid')], 'ana');

    const linhaDaEspera = montarFila(f, { vista: 'esperando' }).secoes[0]?.linhas.find((l) => l.slug === 'dm-tel');
    expect(linhaDaEspera).toMatchObject({ responsavel: 'ana', responsavelNome: 'Ana Souza', departamentoNome: 'Suporte', departamentoSugerido: true });
    // Com responsável, a espera sai da Fila.
    expect(montarFila(f, { vista: 'fila' }).ordem).toEqual([]);
  });

  it('filaDoDono: lado LID da DM partida mostra a atribuição gravada no telefone', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(
      join(eq(), 'usuarios.json'),
      JSON.stringify([{ login: 'ana', nome: 'Ana Souza', senha: 'scrypt$x$y', ativo: true, versao: 1, chats: [], criadoEm: '2026-10-06T12:00:00.000Z', ultimoAcesso: null }]),
    );
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify(DEPARTAMENTOS));
    await writeFile(join(eq(), 'atribuicoes.json'), JSON.stringify({ 'dm-tel': ATRIBUICAO_IA }));
    irmaos.set('dm-lid', 'dm-tel');
    buildInbox.mockResolvedValueOnce([esperaFake('dm-lid', 'Carla')]);

    const f = await mod.filaDoDono();
    irmaos.clear();

    const linha = montarFila(f, { vista: 'esperando' }).secoes[0]?.linhas.find((l) => l.slug === 'dm-lid');
    expect(linha).toMatchObject({ responsavel: 'ana', departamentoNome: 'Suporte' });
  });

  it('filaDoDono e filaDaEquipe passam priorizarNovas: true ao buildInbox', async () => {
    buildInbox.mockResolvedValueOnce([]);
    await mod.filaDaEquipe(new Set(['grupo-a']), (s) => s, [grupo('grupo-a')], 'ana');
    expect(buildInbox).toHaveBeenLastCalledWith(
      expect.objectContaining({ slugs: new Set(['grupo-a']), priorizarNovas: true }),
    );
    buildInbox.mockResolvedValueOnce([]);
    await mod.filaDoDono();
    expect(buildInbox).toHaveBeenLastCalledWith(expect.objectContaining({ priorizarNovas: true }));
  });
});

describe('paraEspera e markedUnread de irmãos de DM', () => {
  const ctxVazio: ContextoAtribuicao = { atribuicoes: {}, departamentos: [], nomeDono: 'Operador', nomeDe: new Map() };
  const triageDe = (extra: Partial<TriageState>): TriageState => ({
    resolved: {}, status: {}, snoozedUntil: {}, markedUnread: {}, muted: {}, notes: {}, lastSeen: {},
    copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {},
    latenciaMaxima: {}, sinaisIgnorados: {}, ...extra, etiquetasPadrao: extra.etiquetasPadrao ?? [],
  });
  const eq = () => join(tmp, 'data', '.equipe');
  const msg = (slug: string, ts: string) =>
    `${JSON.stringify({
      id: `m-${slug}`,
      groupJid: `${slug}@s.whatsapp.net`,
      group: slug,
      sender: '5511999990000@s.whatsapp.net',
      senderName: 'Carla',
      fromMe: false,
      timestamp: ts,
      type: 'text',
      text: 'oi',
    })}\n`;

  it('paraEspera propaga ultimaEm do timestamp e temNova do item', () => {
    const item = {
      ...esperaFake('dm-tel', 'Carla'),
      reason: 'client-waiting' as const,
      timestamp: '2026-12-15T11:55:00.000Z',
      waitingMs: 300_000,
      band: 'fresh' as const,
      waitingLabel: 'há 5 min',
      temNova: true,
    };
    expect(mod.paraEspera(item)).toMatchObject({
      slug: 'dm-tel',
      desde: item.waitingSince,
      ultimaEm: '2026-12-15T11:55:00.000Z',
      temNova: true,
    });
  });

  it('paraConversa: irmaosChaves (7º) detecta markedUnread no irmão; placas continuam no 6º', () => {
    const triage = triageDe({ markedUnread: { 'dm-lid': true } });
    const c = mod.paraConversa(
      grupo('dm-tel'),
      ctxVazio,
      'dm-tel',
      triage,
      Date.parse('2026-12-15T12:00:00.000Z'),
      ['ABC1D23'],
      ['dm-tel', 'dm-lid'],
    );
    expect(c).toMatchObject({ markedUnread: true, naoLidas: 1, placas: ['ABC1D23'] });
    const semIrmao = mod.paraConversa(
      grupo('dm-tel'),
      ctxVazio,
      'dm-tel',
      triage,
      Date.parse('2026-12-15T12:00:00.000Z'),
      ['ABC1D23'],
    );
    expect(semIrmao.markedUnread).toBe(false);
  });

  it('adia só na fila do dono, restaura ao vencer e distingue silêncio do painel e do WhatsApp', async () => {
    const raiz = join(tmp, 'data');
    const slug = 'dm-adiada';
    await mkdir(join(raiz, slug), { recursive: true });
    await writeFile(join(raiz, slug, 'messages.jsonl'), msg(slug, '2025-01-01T00:00:00Z'));
    const pendente = [esperaFake(slug, 'Carla')];
    buildInbox.mockResolvedValueOnce(pendente).mockResolvedValueOnce(pendente).mockResolvedValueOnce(pendente);
    await writeFile(join(raiz, '.triage.json'), JSON.stringify({ snoozedUntil: { [slug]: '2999-01-01T00:00:00Z' } }));
    const f = await mod.filaDoDono();
    expect(f.esperando).toHaveLength(0);
    expect(montarFila(f, { vista: 'adiadas' }).ordem).toEqual([slug]);
    const equipe = await mod.filaDaEquipe(new Set([slug]), (s) => s, [grupo(slug)], 'ana');
    expect(equipe.esperando.map((e) => e.slug)).toEqual([slug]);
    await writeFile(join(raiz, '.triage.json'), JSON.stringify({ snoozedUntil: { [slug]: '2025-01-02T00:00:00Z' } }));
    expect((await mod.filaDoDono()).esperando.map((e) => e.slug)).toEqual([slug]);
    await writeFile(join(raiz, '.triage.json'), JSON.stringify({ muted: { [slug]: true } }));
    expect((await mod.filaDoDono()).conversas.find((c) => c.slug === slug))
      .toMatchObject({ silenciada: false, silenciadaNoPainel: true });
  });

  it('filaDoDono: markedUnread só no irmão aparece na conversa do outro lado', async () => {
    await mkdir(join(tmp, 'data', 'dm-tel'), { recursive: true });
    await mkdir(join(tmp, 'data', 'dm-lid'), { recursive: true });
    await writeFile(join(tmp, 'data', 'dm-tel', 'messages.jsonl'), msg('dm-tel', '2026-12-15T11:00:00.000Z'));
    await writeFile(join(tmp, 'data', 'dm-lid', 'messages.jsonl'), msg('dm-lid', '2026-12-15T11:00:00.000Z'));
    await writeFile(
      join(tmp, 'data', '.triage.json'),
      JSON.stringify({ markedUnread: { 'dm-lid': true }, lastSeen: {}, resolved: {}, status: {}, snoozedUntil: {}, muted: {}, notes: {}, etiquetas: {}, etiquetasPadrao: [] }),
    );
    await mkdir(eq(), { recursive: true });
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify(DEPARTAMENTOS));
    irmaos.set('dm-lid', 'dm-tel');
    irmaos.set('dm-tel', 'dm-tel');
    buildInbox.mockResolvedValueOnce([]);

    const f = await mod.filaDoDono();
    irmaos.clear();

    const tel = f.conversas.find((c) => c.slug === 'dm-tel');
    expect(tel).toMatchObject({ markedUnread: true, naoLidas: expect.any(Number) });
    expect(tel!.naoLidas).toBeGreaterThanOrEqual(1);
  });

  it('filaDaEquipe: chats=dm-tel e lista=dm-lid — markedUnread só no tel marca o lid', async () => {
    await mkdir(eq(), { recursive: true });
    await writeFile(
      join(eq(), 'usuarios.json'),
      JSON.stringify([{ login: 'ana', nome: 'Ana Souza', senha: 'scrypt$x$y', ativo: true, versao: 1, chats: [], criadoEm: '2026-10-06T12:00:00.000Z', ultimoAcesso: null }]),
    );
    await writeFile(join(eq(), 'departamentos.json'), JSON.stringify([]));
    await writeFile(join(eq(), 'atribuicoes.json'), JSON.stringify({}));
    await writeFile(
      join(tmp, 'data', '.triage.json'),
      JSON.stringify({ markedUnread: { 'dm-tel': true }, lastSeen: {}, resolved: {}, status: {}, snoozedUntil: {}, muted: {}, notes: {}, etiquetas: {}, etiquetasPadrao: [] }),
    );
    const canonicoDe = (slug: string) => (slug === 'dm-lid' ? 'dm-tel' : slug);
    buildInbox.mockResolvedValueOnce([]);

    const f = await mod.filaDaEquipe(new Set(['dm-tel']), canonicoDe, [grupo('dm-lid')], 'ana');

    expect(f.conversas).toHaveLength(1);
    expect(f.conversas[0]).toMatchObject({ slug: 'dm-lid', markedUnread: true });
    expect(f.conversas[0]!.naoLidas).toBeGreaterThanOrEqual(1);
  });
});

describe('identidadeDaCaixa', () => {
  it('sem login ou com o dono logado, a Caixa é do dono (@dono) e "Você" é o login do painel', () => {
    expect(mod.identidadeDaCaixa(null, 'scursel')).toEqual({ eu: '@dono', donoLogin: 'scursel' });
    expect(mod.identidadeDaCaixa({ papel: 'dono', login: 'scursel' }, 'scursel')).toEqual({ eu: '@dono', donoLogin: 'scursel' });
    expect(mod.identidadeDaCaixa({ papel: 'dono', login: 'scursel' }, null)).toEqual({ eu: '@dono', donoLogin: null });
  });

  it('conta com acesso de administrador usa o próprio login, não o do dono', () => {
    const quem = { papel: 'atendente' as const, login: 'ana', admin: true as const };
    expect(mod.identidadeDaCaixa(quem, 'scursel')).toEqual({ eu: 'ana', donoLogin: 'ana' });
  });
});

describe('multi-linha: entregas e eventos por linha', () => {
  it('iaDaCaixa consulta as portas das duas linhas e funde com a chave da conversa', async () => {
    await writeFile(join(tmp, 'data', '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    const urls: string[] = [];
    const fetchReal = globalThis.fetch;
    globalThis.fetch = (async (url: unknown) => {
      const u = String(url);
      urls.push(u);
      const slug = u.startsWith('http://127.0.0.1:4311') ? 'dm-5511' : 'grupo-a';
      return new Response(JSON.stringify({
        entregas: [{ ticket: `t-${slug}`, slug, estado: 'entregando', enviados: 1, total: 2, entregarEm: '' }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
    try {
      const ia = await mod.iaDaCaixa();
      expect(urls.sort()).toEqual(['http://127.0.0.1:4310/entregas', 'http://127.0.0.1:4311/entregas']);
      expect(ia.entregas.map((e) => e.slug).sort()).toEqual(['grupo-a', 'oficina--dm-5511']);
    } finally {
      globalThis.fetch = fetchReal;
    }
  });

  it('eventosDaConversa lê o .entregas.jsonl da linha da chave', async () => {
    const dirOficina = join(tmp, 'data', 'linhas', 'oficina');
    await mkdir(dirOficina, { recursive: true });
    await appendFile(join(dirOficina, '.entregas.jsonl'), evento('dm-5511', '2026-11-25T10:00:00.000Z'));
    await appendFile(join(dirOficina, '.entregas.jsonl'), evento('outra', '2026-11-25T10:01:00.000Z'));
    const eventos = await mod.eventosDaConversa('oficina--dm-5511');
    expect(eventos).toHaveLength(1);
    expect(eventos[0].slug).toBe('dm-5511');
  });
});
