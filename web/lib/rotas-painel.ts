/**
 * Rotas que os componentes da conversa chamam. O painel do dono usa as rotas
 * de sempre; a área de atendimento usa as próprias, endereçadas por slug (o
 * atendente nunca informa jid nem número).
 */
export type ModoPainel = 'dono' | 'atendimento';

export interface Pedido {
  url: string;
  body: Record<string, unknown>;
}

export interface MsgAlvo {
  id: string;
  groupJid: string;
  sender: string;
  fromMe?: boolean;
}

interface ConsultaMensagens {
  before?: string;
  limit?: number;
  incluirUltimoAtendimento?: boolean;
}

export interface RotasPainel {
  modo: ModoPainel;
  inicio: string;
  /** A fila da Caixa (para onde o "voltar" da conversa leva). */
  caixa: string;
  /** Dados da fila, para a Caixa se atualizar sem refazer a página. */
  fila: string;
  /** POST explícito que dispara a sugestão de departamento da IA (o GET da fila só lê). */
  classificar: string;
  chat(slug: string): string;
  status: string;
  respostasProntas: string;
  busca(q: string, slug?: string): string;
  mensagens(slug: string, q?: ConsultaMensagens): string;
  presenca(slug: string): string;
  midia(mediaPath: string): string;
  transcrever(slug: string, mediaPath: string): Pedido;
  documento(slug: string, mediaPath: string): Pedido;
  reagir(slug: string, m: MsgAlvo, emoji: string): Pedido;
  editar(slug: string, m: MsgAlvo, texto: string): Pedido;
  apagar(slug: string, m: MsgAlvo): Pedido;
  enviarTexto(
    slug: string,
    jid: string | null,
    texto: string,
    opts?: { mentions?: string[]; quotedId?: string },
  ): Pedido | null;
  enviarMidia(slug: string, jid: string | null): { url: string; campos: Record<string, string> } | null;
  visto(slug: string, iso: string): Pedido;
  recursos: { copiloto: boolean; time: boolean };
  /** Resposta 401 de uma rota da área manda pro login (sessão vencida ou conta desativada). */
  aoNaoAutenticado: boolean;
}

const enc = encodeURIComponent;
const caminho = (p: string) => p.split('/').map(enc).join('/');

function consulta(slug: string, q?: ConsultaMensagens): string {
  let s = `slug=${enc(slug)}`;
  if (q?.before) s += `&before=${enc(q.before)}`;
  if (q?.limit) s += `&limit=${q.limit}`;
  if (q?.incluirUltimoAtendimento) s += '&ultimoAtendimento=1';
  return s;
}

const DONO: RotasPainel = {
  modo: 'dono',
  inicio: '/',
  caixa: '/inbox',
  fila: '/api/caixa/fila',
  classificar: '/api/caixa/classificar',
  chat: (slug) => `/g/${slug}`,
  status: '/api/status',
  respostasProntas: '/api/respostas-prontas',
  busca: (q, slug) => `/api/busca?q=${enc(q)}${slug ? `&slug=${enc(slug)}` : ''}`,
  mensagens: (slug, q) => `/api/messages?${consulta(slug, q)}`,
  presenca: (slug) => `/api/presence?slug=${enc(slug)}`,
  midia: (p) => `/api/media/${caminho(p)}`,
  transcrever: (slug, mediaPath) => ({ url: '/api/transcribe', body: { slug, mediaPath } }),
  documento: (_slug, mediaPath) => ({ url: '/api/document', body: { mediaPath } }),
  reagir: (slug, m, emoji) => ({
    url: '/api/react',
    body: { jid: m.groupJid, msgId: m.id, participant: m.sender, fromMe: m.fromMe, emoji, slug },
  }),
  editar: (slug, m, texto) => ({
    url: '/api/edit-message',
    body: { jid: m.groupJid, msgId: m.id, text: texto, slug },
  }),
  apagar: (slug, m) => ({
    url: '/api/delete-message',
    body: { jid: m.groupJid, msgId: m.id, participant: m.sender, fromMe: m.fromMe, slug },
  }),
  enviarTexto: (slug, jid, texto, opts) =>
    jid
      ? {
          url: '/api/send',
          body: {
            jid,
            slug,
            text: texto,
            ...(opts?.mentions?.length ? { mentions: opts.mentions } : {}),
            ...(opts?.quotedId ? { citar: opts.quotedId } : {}),
          },
        }
      : null,
  enviarMidia: (slug, jid) => (jid ? { url: '/api/send-media', campos: { jid, slug } } : null),
  visto: (slug, iso) => ({ url: '/api/triage', body: { action: 'lastSeen', slug, value: iso } }),
  recursos: { copiloto: true, time: true },
  aoNaoAutenticado: false,
};

const BASE = '/api/atendimento';

const ATENDIMENTO: RotasPainel = {
  modo: 'atendimento',
  inicio: '/atendimento',
  caixa: '/atendimento',
  fila: `${BASE}/fila`,
  classificar: `${BASE}/classificar`,
  chat: (slug) => `/atendimento/g/${slug}`,
  status: `${BASE}/status`,
  respostasProntas: `${BASE}/respostas-prontas`,
  busca: (q, slug) => `${BASE}/busca?q=${enc(q)}${slug ? `&slug=${enc(slug)}` : ''}`,
  mensagens: (slug, q) => `${BASE}/mensagens?${consulta(slug, q)}`,
  presenca: (slug) => `${BASE}/presenca?slug=${enc(slug)}`,
  midia: (p) => `${BASE}/midia/${caminho(p)}`,
  transcrever: (slug, mediaPath) => ({ url: `${BASE}/transcrever`, body: { slug, mediaPath } }),
  documento: (slug, mediaPath) => ({ url: `${BASE}/documento`, body: { slug, mediaPath } }),
  reagir: (slug, m, emoji) => ({ url: `${BASE}/reagir`, body: { slug, msgId: m.id, emoji } }),
  editar: (slug, m, texto) => ({ url: `${BASE}/editar`, body: { slug, msgId: m.id, texto } }),
  apagar: (slug, m) => ({ url: `${BASE}/apagar`, body: { slug, msgId: m.id } }),
  enviarTexto: (slug, _jid, texto, opts) => ({
    url: `${BASE}/enviar`,
    body: {
      slug,
      texto,
      ...(opts?.mentions?.length ? { mentions: opts.mentions } : {}),
      ...(opts?.quotedId ? { citar: opts.quotedId } : {}),
    },
  }),
  enviarMidia: (slug) => ({ url: `${BASE}/enviar-midia`, campos: { slug } }),
  visto: (slug) => ({ url: `${BASE}/visto`, body: { slug } }),
  recursos: { copiloto: false, time: false },
  aoNaoAutenticado: true,
};

export function rotasPainel(modo: ModoPainel): RotasPainel {
  return modo === 'atendimento' ? ATENDIMENTO : DONO;
}

/** Pra onde ir quando uma rota responde `status`; null = fica onde está. */
export function destinoSemSessao(rotas: RotasPainel, status: number, caminhoAtual: string): string | null {
  if (status !== 401 || !rotas.aoNaoAutenticado) return null;
  return `/login?next=${enc(caminhoAtual)}`;
}
