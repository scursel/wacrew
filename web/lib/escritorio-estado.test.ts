import { describe, expect, it } from 'vitest';
import type { CaixaEntrada } from './caixa-de-entrada';
import type { ContextoAtribuicao } from './caixa-dados';
import type { GroupSummary } from './data';
import type { Dashboard } from './dashboard';
type LinksMap = Record<string, { repoPath?: string; github?: string; cliente?: string }>;
import type { TriageState } from './triage';
import { CATALOGO_VAZIO, montarClientesAutocenter } from './escritorio-estado';
import { cfgPadraoDeDepartamentos } from './escritorio-zonas';

const AGORA = Date.parse('2026-11-28T15:00:00.000Z');

const grupo = (slug: string, name = slug, lastTimestamp: string | null = '2026-11-28T12:00:00.000Z'): GroupSummary => ({
  slug,
  name,
  messageCount: 3,
  lastTimestamp,
  avatarPath: null,
  lastPreview: 'oi',
  unread: 0,
});

const caixaVazia: CaixaEntrada = {
  agora_brt: '2026-11-28T15:00:00-03:00',
  modo: 'todos',
  desde: null,
  total: 0,
  itens: [],
  encerrados: 0,
  antigos: [],
};
const dashVazio: Dashboard = {
  geradoEm: '2026-01-01T00:00:00.000Z',
  linhas: [],
  totais: { clientes: 0 },
};
const linksVazio: LinksMap = {};
const assentosVazio = {};
const triageVazio: TriageState = {
  resolved: {},
  status: {},
  snoozedUntil: {},
  markedUnread: {},
  muted: {},
  notes: {},
  lastSeen: {},
  copilot: {},
  alertar: {},
  autonomo: {},
  typos: {},
  memorySources: {},
  etiquetas: {},
  etiquetasPadrao: [],
  latenciaMaxima: {},
  sinaisIgnorados: {},
};

const deps = [
  { id: 'vendas', nome: 'Vendas', descricao: '', membros: ['ana'] },
  { id: 'financeiro', nome: 'Financeiro', descricao: '', membros: [] },
];
const cfg = cfgPadraoDeDepartamentos(deps);

const ctxBase: ContextoAtribuicao = {
  atribuicoes: {},
  departamentos: deps,
  nomeDono: 'Operador',
  nomeDe: new Map([['ana', 'Ana Vendas']]),
};

function montar(input: {
  groups: GroupSummary[];
  ctx?: ContextoAtribuicao;
  triage?: TriageState;
  caixa?: CaixaEntrada;
  links?: LinksMap;
  canonicoDe?: (s: string) => string;
}) {
  return montarClientesAutocenter(
    input.links ?? linksVazio,
    dashVazio,
    input.caixa ?? caixaVazia,
    input.groups,
    input.triage ?? triageVazio,
    assentosVazio,
    AGORA,
    input.ctx ?? ctxBase,
    input.canonicoDe ?? ((s) => s),
    cfg,
    CATALOGO_VAZIO,
  );
}

describe('montarClientesAutocenter', () => {
  it('DM com dept Vendas e atribuição entra sem projeto em links', () => {
    const dm = 'dm-5511999999999';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [dm]: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-28T10:00:00.000Z',
        },
      },
    };
    const out = montar({ groups: [grupo(dm, 'Carla')], ctx });
    const c = out.find((x) => x.slug === dm);
    expect(c).toBeDefined();
    expect(c).toMatchObject({
      canonico: dm,
      departamento: 'vendas',
      responsavel: 'ana',
      responsavelNome: 'Ana Vendas',
      zonaAutocenter: 'vendas',
      visivelAutocenter: true,
    });
    expect(out.some((x) => x.slug === dm)).toBe(true);
  });

  it('sem responsável (dept só da IA) → recepção', () => {
    const slug = 'cliente-x';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [slug]: {
          departamento: 'vendas',
          origemDepartamento: 'ia',
          responsavel: null,
          desde: '2026-11-28T10:00:00.000Z',
        },
      },
    };
    const out = montar({ groups: [grupo(slug)], ctx });
    expect(out[0]).toMatchObject({
      zonaAutocenter: 'recepcao',
      responsavel: null,
      departamento: 'vendas',
    });
  });

  it('resolvida via triage.resolved → resolvido e zona saindo', () => {
    const slug = 'grupo-res';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [slug]: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-28T09:00:00.000Z',
        },
      },
    };
    const triage: TriageState = {
      ...triageVazio,
      resolved: { [slug]: '2026-11-28T11:00:00.000Z' },
    };
    const out = montar({
      groups: [grupo(slug, slug, '2026-11-28T10:00:00.000Z')],
      ctx,
      triage,
    });
    expect(out[0]).toMatchObject({
      statusConversa: 'resolvida',
      resolvedCut: '2026-11-28T11:00:00.000Z',
      resolvido: true,
      zonaAutocenter: 'saindo',
    });
  });

  it('resolvidoEm na atribuição sozinho não força resolvido nem saindo', () => {
    const slug = 'grupo-em';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [slug]: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-28T09:00:00.000Z',
          resolvidoEm: '2026-11-28T11:00:00.000Z',
        },
      },
    };
    const out = montar({ groups: [grupo(slug)], ctx });
    expect(out[0]).toMatchObject({
      resolvido: false,
      statusConversa: 'aberta',
      zonaAutocenter: 'vendas',
    });
  });

  it('exclui arquivada e conversa antiga sem gatilho na janela', () => {
    const velho = grupo('velho', 'Velho', '2026-01-01T12:00:00.000Z');
    const arquivado = { ...grupo('arq'), archived: true };
    const out = montar({ groups: [velho, arquivado] });
    expect(out.some((x) => x.slug === 'velho')).toBe(false);
    expect(out.some((x) => x.slug === 'arq')).toBe(false);
  });

  it('mantém esperando, atividade recente e atribuição tocada ≤ 7 dias', () => {
    const recente = grupo('recente', 'Recente', '2026-11-27T12:00:00.000Z');
    const caixa: CaixaEntrada = {
      ...caixaVazia,
      itens: [
        {
          grupo: 'fila',
          nome: 'Fila',
          projeto: null,
          esperando: {
            motivo: 'cliente_esperando',
            de: 'Cliente',
            previa: 'oi',
            desde: '2026-11-28T10:00:00.000Z',
            desde_brt: '28/11 07:00',
            ha: '5h',
            ultimaEm: '2026-11-28T10:00:00.000Z',
            ultima_brt: '28/11 07:00',
            ultima_ha: '5h',
            faixa: 'warm',
          },
          ultima: { quando: '2026-06-01T00:00:00.000Z', previa: 'oi' },
          do_cliente_desde: 1,
        },
      ],
    };
    const ctxAttr: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        antigo: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-25T10:00:00.000Z',
        },
      },
    };
    const out = montar({
      groups: [recente, grupo('fila', 'Fila', '2026-01-01T00:00:00.000Z'), grupo('antigo')],
      caixa,
      ctx: ctxAttr,
    });
    expect(out.map((c) => c.slug).sort()).toEqual(['antigo', 'fila', 'recente']);
  });

  it('resolução no irmão LID contamina o representante telefone', () => {
    const tel = 'dm-5511999999999';
    const lid = 'dm-1234@lid';
    const triage: TriageState = {
      ...triageVazio,
      resolved: { [lid]: '2026-11-28T11:00:00.000Z' },
    };
    const out = montar({
      groups: [
        grupo(tel, 'Carla tel', '2026-11-28T10:00:00.000Z'),
        grupo(lid, 'Carla lid', '2026-11-28T09:00:00.000Z'),
      ],
      triage,
      canonicoDe: (s) => (s === lid ? tel : s),
    });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      statusConversa: 'resolvida',
      resolvido: true,
      zonaAutocenter: 'saindo',
    });
  });

  it('espera de 10 dias reativada há 1 h não fica atrás de espera de 1 h: a parada mede pela última fala', () => {
    const item = (slug: string, desde: string, ultimaFalaCliente: string, ultimaMsgGrupo = ultimaFalaCliente) => ({
      grupo: slug,
      nome: slug,
      projeto: null,
      esperando: {
        motivo: 'cliente_esperando' as const,
        de: 'Cliente',
        previa: 'oi',
        desde,
        desde_brt: '',
        ha: '',
        ultimaEm: ultimaFalaCliente,
        ultima_brt: '',
        ultima_ha: '',
        faixa: 'warm' as const,
      },
      ultima: { quando: ultimaMsgGrupo, previa: 'oi' },
      do_cliente_desde: 1,
    });
    const caixa: CaixaEntrada = {
      ...caixaVazia,
      itens: [
        // 10 dias de espera (desde 18/11), mas o cliente voltou a escrever há 1 h;
        // a última mensagem do grupo (14:30) é de terceiro, não a fala do cliente (14:00).
        item('reativada', '2026-11-18T15:00:00.000Z', '2026-11-28T14:00:00.000Z', '2026-11-28T14:30:00.000Z'),
        item('uma-hora', '2026-11-28T14:00:00.000Z', '2026-11-28T14:00:00.000Z'),
      ],
    };
    const out = montar({
      groups: [
        grupo('reativada', 'Reativada', '2026-11-28T14:30:00.000Z'),
        grupo('uma-hora', 'Uma Hora', '2026-11-28T14:00:00.000Z'),
      ],
      caixa,
    });
    // Sem o instante da última fala no card, a espera de 10 dias vira "parada" e perde para a de 1 h.
    expect(out.map((c) => c.slug)).toEqual(['reativada', 'uma-hora']);
    // Vale a fala do cliente (14:00), não a última mensagem do grupo (14:30).
    expect(out[0]).toMatchObject({ ultimaEsperaEm: '2026-11-28T14:00:00.000Z' });
  });

  it('popula ultimaAtividadeMs a partir da última mensagem', () => {
    const out = montar({ groups: [grupo('cliente-a', 'Cliente A', '2026-11-28T14:30:00.000Z')] });
    expect(out[0]).toMatchObject({
      ultimaAtividadeMs: Date.parse('2026-11-28T14:30:00.000Z'),
    });
  });

  it('sem última mensagem, ultimaAtividadeMs é null', () => {
    const slug = 'cliente-b';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [slug]: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-28T10:00:00.000Z',
        },
      },
    };
    const out = montar({ groups: [grupo(slug, 'Cliente B', null)], ctx });
    expect(out[0]).toMatchObject({ ultimaAtividadeMs: null });
  });

  it('deduplica irmãos DM pelo slug canônico', () => {
    const tel = 'dm-5511999999999';
    const lid = 'dm-1234@lid';
    const ctx: ContextoAtribuicao = {
      ...ctxBase,
      atribuicoes: {
        [tel]: {
          departamento: 'vendas',
          origemDepartamento: 'manual',
          responsavel: 'ana',
          desde: '2026-11-28T10:00:00.000Z',
        },
      },
    };
    const out = montar({
      groups: [grupo(tel, 'Carla tel'), grupo(lid, 'Carla lid')],
      ctx,
      canonicoDe: (s) => (s === lid ? tel : s),
    });
    expect(out).toHaveLength(1);
    expect(out[0]?.canonico).toBe(tel);
  });
});