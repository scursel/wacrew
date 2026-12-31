import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/components/GroupWorkspace', () => ({ GroupWorkspace: () => null }));
vi.mock('@/lib/equipe/pagina', () => ({
  paginaDoAtendente: async () => ({
    a: { usuario: { login: 'ana' }, chats: new Set(['inexistente', 'oficina--grupo', 'novo', 'dm-5511000000001', 'dm-5511000000002']) },
    canonicoDe: (slug: string) => slug,
  }),
}));

const paginaDono = () => import('../app/(painel)/(caixa)/g/[slug]/page');
const paginaEquipe = () => import('../app/atendimento/g/[slug]/page');
const abrir = async (pagina: typeof paginaDono | typeof paginaEquipe, slug: string) =>
  (await pagina()).default({ params: Promise.resolve({ slug }) });
let raiz: string;

beforeAll(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'wac-conversa-'));
  vi.stubEnv('WAC_DATA_DIR', raiz);
  vi.stubEnv('PANEL_USER', 'operador');
  vi.stubEnv('PANEL_PASS', '');
  await mkdir(join(raiz, 'novo'));
  await mkdir(join(raiz, '.equipe'));
  // O primeiro envio deixa a atribuição na linha certa antes de o histórico chegar.
  await writeFile(join(raiz, '.equipe', 'atribuicoes.json'), JSON.stringify({
    'oficina--dm-5511999999999': { responsavel: '@dono', desde: '2026-12-01T00:00:00Z' },
    'oficina--dm-5511888800011': { responsavel: 'ana', desde: '2026-12-01T00:00:00Z' },
  }));
  // DM numérica com JSONL vazio ou só com linhas inválidas: a pasta e o arquivo
  // existem, mas não há NENHUMA mensagem válida (regressão: ganhava resumo sem
  // mensagens e liberava gestão para o dono e envio para a atendente).
  await mkdir(join(raiz, 'dm-5511000000001'));
  await writeFile(join(raiz, 'dm-5511000000001', 'messages.jsonl'), '');
  await mkdir(join(raiz, 'dm-5511000000002'));
  await writeFile(join(raiz, 'dm-5511000000002', 'messages.jsonl'), '{linha corrompida\n<<<');
  await writeFile(
    join(raiz, '.equipe', 'usuarios.json'),
    JSON.stringify([
      {
        login: 'ana',
        nome: 'Ana Silva',
        ativo: false,
        versao: 2,
        senha: 'privado',
        chats: [],
        criadoEm: '2026-01-01',
      },
    ]),
  );
  await mkdir(join(raiz, 'historico'));
  const mensagem = {
    type: 'text',
    group: 'Histórico',
    groupJid: '1@g.us',
    sender: '55@s.whatsapp.net',
    senderName: 'Ana',
  };
  const lid = '40000000000001';
  await mkdir(join(raiz, `dm-${lid}`));
  await writeFile(
    join(raiz, '.contacts.json'),
    JSON.stringify({ contacts: { [lid]: { lid, phone: '5511999999999' } } }),
  );
  await writeFile(
    join(raiz, `dm-${lid}`, 'messages.jsonl'),
    JSON.stringify({
      ...mensagem,
      id: 'lid',
      timestamp: '2026-10-07T10:00:00Z',
      text: 'oi',
      groupJid: `${lid}@lid`,
    }),
  );
  await writeFile(
    join(raiz, 'historico', 'messages.jsonl'),
    [
      {
        ...mensagem,
        id: 'a',
        timestamp: '2026-10-07T10:00:00Z',
        fromMe: true,
        sender: '99@s.whatsapp.net',
        ator: 'painel',
        usuario: 'ana',
        text: 'orçamento',
      },
      {
        ...mensagem,
        id: 'b',
        timestamp: '2026-10-07T10:01:00Z',
        quotedId: 'a',
        quotedText: 'orçamento',
        text: 'ok',
      },
    ]
      .map((m) => JSON.stringify(m))
      .join('\n'),
  );
  const padrao = {
    id: 'principal',
    rotulo: 'Loja',
    cor: 'accent',
    ultimos4: '',
    controlPort: 4310,
    dataDir: '.',
    authDir: '../sessao',
    groupsConfig: 'grupos.json',
    padrao: true,
    ativa: true,
  };
  await writeFile(
    join(raiz, '.linhas.json'),
    JSON.stringify({
      versao: 1,
      linhas: [
        padrao,
        {
          ...padrao,
          id: 'oficina',
          rotulo: 'Oficina',
          dataDir: 'linhas/oficina',
          authDir: '../outra',
          groupsConfig: 'oficina.json',
          controlPort: 4311,
          padrao: false,
        },
      ],
    }),
  );
  await writeFile(
    join(raiz, 'oficina.json'),
    JSON.stringify([{ id: '123@g.us', name: 'Grupo renomeado', slug: 'grupo', watch: false }]),
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await rm(raiz, { recursive: true, force: true });
});

describe('abertura sem histórico', () => {
  it('cartão novo abre o formulário na mesma linha, sem liberar a DM ausente por URL direta', async () => {
    const params = Promise.resolve({ slug: 'oficina--dm-5511888877777' });
    const pagina = (await paginaDono()).default;
    await expect(pagina({ params })).rejects.toThrow(/404/);
    await expect(pagina({ params, searchParams: Promise.resolve({ iniciar: '1' }) })).rejects.toMatchObject({
      digest: expect.stringContaining('/novo?modo=contato&numero=5511888877777&linha=oficina'),
    });
    const novo = (await import('../app/(painel)/novo/page')).default;
    const tela = await novo({ searchParams: Promise.resolve({ modo: 'contato', numero: '5511888877777', linha: 'oficina' }) });
    expect(tela.props).toMatchObject({ modo: 'contato', numeroInicial: '5511888877777', linhaInicial: 'oficina' });
  });
  for (const pagina of [paginaDono, paginaEquipe]) {
    it(`recusa uma conversa inexistente e preserva a pasta nova e o grupo sem captura (${pagina.name})`, async () => {
      await expect(abrir(pagina, 'inexistente')).rejects.toThrow(/404/);
      expect((await abrir(pagina, 'novo')).props.aguardandoHistorico).toBe(true);
      expect((await abrir(pagina, 'oficina--grupo')).props.groupName).toBe('Grupo renomeado');
    });
    it(`DM numérica com JSONL vazio ou só inválido fica aguardando o histórico, sem liberar ações (${pagina.name})`, async () => {
      // Regressão: o resumo existia (arquivo presente) e a tela abria com gestão e
      // envio liberados sobre zero mensagens. Agora decide pelo histórico válido fundido.
      for (const slug of ['dm-5511000000001', 'dm-5511000000002']) {
        const props = (await abrir(pagina, slug)).props;
        expect(props.aguardandoHistorico).toBe(true);
        expect(props.messages).toEqual([]);
      }
    });
  }
  it('permite primeiro contato em outra linha sem confundir o grupo com a linha principal', async () => {
    expect((await abrir(paginaDono, 'oficina--dm-5511999999999')).props.aguardandoHistorico).toBe(
      true,
    );
    await expect(abrir(paginaDono, 'grupo')).rejects.toThrow(/404/);
    await expect(abrir(paginaDono, 'desconhecida--dm-5511999999999')).rejects.toThrow(/404/);
  });
  it.each(['dm-000', 'dm-5511000000099', 'oficina--dm-5511000000001'])(
    'não abre uma DM numérica inexistente só pelo formato do slug (%s)',
    async (slug) => {
      await expect(abrir(paginaDono, slug)).rejects.toThrow(/404/);
      await expect(abrir(paginaEquipe, slug)).rejects.toThrow(/404/);
    },
  );
  it('a exceção para primeiro contato nunca libera chats de fora da conta', async () => {
    await expect(abrir(paginaEquipe, 'dm-5511999999999')).rejects.toThrow(/404/);
    await expect(abrir(paginaEquipe, 'oficina--dm-5511999999999')).rejects.toThrow(/404/);
    await expect(abrir(paginaEquipe, 'dm-5511888800011')).rejects.toThrow(/404/);
    expect((await abrir(paginaEquipe, 'oficina--dm-5511888800011')).props.aguardandoHistorico).toBe(true);
  });
  it('abre pelo telefone quando só o outro identificador tem histórico', async () => {
    const { messages, aguardandoHistorico } = (await abrir(paginaDono, 'dm-5511999999999')).props;
    expect(messages).toMatchObject([{ id: 'lid' }]);
    expect(aguardandoHistorico).toBeFalsy();
  });
  it('busca e citação fora da janela conservam a autoria, respeitando os chats autorizados', async () => {
    const { janelaComCitacoes, buscaComAutores } = await import('./autores-conversa');
    const [resposta] = await janelaComCitacoes(['historico'], { limit: 1 });
    expect(resposta?.autorCitado).toEqual({ fromMe: true, ator: 'painel', usuario: 'ana' });
    const busca = { slug: 'historico', q: 'orçamento' };
    expect((await buscaComAutores(busca)).resultados[0]).toMatchObject({
      ator: 'painel',
      usuario: 'ana',
      linha: 'principal',
    });
    expect((await buscaComAutores({ ...busca, allowedSlugs: new Set() })).resultados).toEqual([]);
  });
  it('exibe o nome antigo sem reativar a conta nem expor dados privados', async () => {
    const { leitor, atribuicao } = (await abrir(paginaDono, 'historico')).props;
    expect(atribuicao.equipe).toEqual([]);
    expect(leitor).toEqual({
      eu: '@dono',
      donoLogin: 'operador',
      equipe: [{ id: 'ana', nome: 'Ana Silva' }],
      versao: null,
    });
  });
  it('o último atendimento identifica a própria resposta mesmo com nomes iguais', async () => {
    const { atendimentoComAutor } = await import('./autores-conversa');
    const { atendimentoParaLeitor } = await import('../app/components/chat/format');
    const resumo = await atendimentoComAutor(['historico'], { historico: '2026-10-07T10:00:30Z' });
    expect(resumo?.autor).toEqual({ fromMe: true, ator: 'painel', usuario: 'ana' });
    const leitor = { donoLogin: 'operador', eu: 'ana', equipe: [{ id: 'bia', nome: 'Ana Silva' }] };
    expect(atendimentoParaLeitor(resumo, leitor)?.atendente).toBe('Você');
    const colega = { ...leitor, eu: 'bia', equipe: [{ id: 'ana', nome: 'Ana Silva' }] };
    expect(atendimentoParaLeitor(resumo, colega)?.atendente).toBe('Ana Silva');
  });
  it('o resumo de atendimento usa o nome do dono e distingue a loja da conta administradora', async () => {
    const { atendimentoParaLeitor } = await import('../app/components/chat/format');
    const leitor = {
      eu: 'gerente',
      donoLogin: 'operador',
      equipe: [{ id: '@dono', nome: 'Marcos' }],
    };
    const anterior = { atendente: null, reabertoPorMensagem: 'a', resolvidoEm: '2026-01-01' };
    const dono = { fromMe: true, ator: 'painel', usuario: 'operador' } as const;
    expect(atendimentoParaLeitor({ ...anterior, autor: dono }, leitor)?.atendente).toBe('Marcos');
    expect(
      atendimentoParaLeitor({ ...anterior, autor: { fromMe: true, origem: 'celular' } }, leitor)
        ?.atendente,
    ).toBe('Loja');
    expect(atendimentoParaLeitor({ ...anterior, autor: { fromMe: true } }, leitor)?.atendente).toBe(
      'Loja',
    );
  });
});
