import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { erroAntiFlood } from './anti-flood-feedback';
import { cloudFetch, cloudJson, cloudPost, cloudPostForm, cloudRequest, mcpRemote } from './cloud';
import type { Contacts } from './contacts';
import { buildContacts, readContactSidecar } from './contacts';
import type { GroupEntry } from './config';
import { readGroupsConfig } from './config';
import type { GroupSummary, MessageView } from './data';
import { listGroups, readGroupMessages } from './data';
import type { TriageState } from './triage';
import { readTriage, setAlert, setAutonomo, setMuted, setNote, setResolved, setTypos, setEtiquetas, setLatenciaMaxima } from './triage';
import { readAgentSeen, setAgentSeenMany } from './agent-seen';
import type { Dashboard } from './dashboard';
import type { CaixaEntrada, OpcoesCaixa } from './caixa-de-entrada';
import type { EntradaEvento, EstadoAgenda, Evento, PatchEvento } from './google/evento';
import { chaveDe, normalizarChave, registroSintetizado, type RegistroLinhas } from './linhas';
import { midiaDeChatRelativa } from './outbound-media';
import { registroDeLinhas, safeDataPath, slugPuroDoPedido, urlDeControleDoPedido } from './paths';
import { canonicalSlug, matchGrupo, type GroupRef } from './resolve-grupo';
import { slugify } from './slug';

/** URL do controle da linha de uma conversa/ pedido (slug manda; `linha` explícita valida). */
function controlePara(opts?: { slug?: string; linha?: string }): string {
  return urlDeControleDoPedido(opts?.slug, opts?.linha);
}

export interface GrupoDeLinha {
  linha: string;
  grupos: GroupRef[];
  /** Slugs puros (pastas) daquela linha. */
  slugs: readonly string[];
}

/**
 * Resolve um identificador (jid, nome, slug ou chave completa) para a chave
 * da conversa certa (multi-linha, fatia 3). Chave composta conhecida volta
 * normalizada. Identificador que existe em MAIS de uma linha é erro
 * explícito listando as chaves — nunca uma escolha silenciosa. Sem match,
 * devolve o slug legado (quem chama trata "não encontrado" como hoje).
 */
export function resolverChaveDoGrupo(grupo: string, deCadaLinha: GrupoDeLinha[], registro: RegistroLinhas): string {
  const normalizada = normalizarChave(grupo, registro);
  if (normalizada.includes('--')) return normalizada;
  const candidatos = new Set<string>();
  for (const { linha, grupos, slugs } of deCadaLinha) {
    const ref = matchGrupo(grupo, grupos);
    if (ref) candidatos.add(chaveDe(linha, canonicalSlug(ref), registro));
    else if (slugs.includes(slugify(grupo))) candidatos.add(chaveDe(linha, slugify(grupo), registro));
  }
  if (candidatos.size === 1) return [...candidatos][0]!;
  if (candidatos.size > 1) {
    throw new Error(`"${grupo}" existe em mais de uma linha: ${[...candidatos].join(', ')} — use a chave completa`);
  }
  return normalizada;
}

/**
 * Fachada de acesso a dados do MCP. Em modo LOCAL (default) delega às libs de
 * hoje (passthrough — comportamento intocado). Em modo REMOTO (mcpRemote())
 * busca os MESMOS dados via HTTP no painel da nuvem; a lógica de domínio
 * (compact, selectNew, resolveDestino...) continua rodando no MCP.
 */

export async function dsGroupMessages(slug: string): Promise<MessageView[]> {
  // all=1: o histórico INTEIRO, como o modo local lê do disco. A rota pagina por
  // default (janela do painel), e uma janela silenciosa aqui fazia buscar, desde,
  // msgId de editar/reagir e o lote de transcrição enxergarem só as últimas 150.
  if (mcpRemote()) return cloudJson(`/api/messages?slug=${encodeURIComponent(slug)}&all=1`);
  return readGroupMessages(slug);
}

export async function dsListGroups(): Promise<GroupSummary[]> {
  if (mcpRemote()) return cloudJson('/api/groups/summary');
  return listGroups();
}

export async function dsTriage(): Promise<TriageState> {
  if (mcpRemote()) return cloudJson('/api/triage');
  return readTriage();
}

/** Shape cru do /api/contacts/raw (Map/Set viram arrays no fio). */
interface ContactsRaw {
  names: [string, string][];
  ownIds: string[];
  teamIds: string[];
  phones: [string, string][];
  lids: string[];
  hasSidecar: boolean;
}

export async function dsContacts(): Promise<Contacts> {
  if (!mcpRemote()) return buildContacts();
  const raw = await cloudJson<ContactsRaw>('/api/contacts/raw');
  return {
    names: new Map(raw.names),
    ownIds: new Set(raw.ownIds),
    teamIds: new Set(raw.teamIds),
    phones: new Map(raw.phones),
    lids: new Set(raw.lids),
    hasSidecar: raw.hasSidecar,
  };
}

/**
   * Registro de linhas do painel (multi-linha, fatia 10): local lê o arquivo;
   * remoto busca /api/linhas. Sem ela confiável, cai para a principal
   * sintetizada (1 linha) — nunca quebra a tool por causa do registro.
   */
export async function dsLinhas(): Promise<RegistroLinhas> {
  if (mcpRemote()) {
    try {
      const d = await cloudJson<{ linhas: RegistroLinhas['linhas'] }>('/api/linhas');
      if (Array.isArray(d.linhas) && d.linhas.length) return { versao: 1, linhas: d.linhas };
    } catch {
      /* cai para o sintetizado abaixo */
    }
    return registroSintetizado();
  }
  return registroDeLinhas();
}

/** Contatos (só sidecar) de UMA linha: o mapa LID↔telefone é por conta. Remoto: funde tudo (sem sidecar por linha na rota). */
export async function dsContactsDaLinha(linha: string): Promise<Contacts> {
  if (mcpRemote()) return dsContacts();
  const s = await readContactSidecar(linha);
  return { names: s.names, ownIds: new Set(), teamIds: new Set(), phones: s.phones, lids: s.lids, hasSidecar: s.hasSidecar };
}

export async function dsGroupsConfig(linha?: string): Promise<GroupEntry[]> {
  if (!mcpRemote()) return readGroupsConfig(linha);
  // No remoto, a fonte é o /api/groups (config real; `?linha=` quando pedida): o `id` é o JID @g.us — o
  // responder usa esse id como DESTINO do envio, então slug no lugar quebra o
  // envio (Baileys não conhece slug). O matchGrupo casa slug slugificando o name.
  return cloudJson<GroupEntry[]>(linha ? `/api/groups?linha=${encodeURIComponent(linha)}` : '/api/groups');
}

export async function dsAgentSeen(): Promise<Record<string, string>> {
  if (mcpRemote()) return cloudJson('/api/agent-seen');
  return readAgentSeen();
}

// ---------- ESCRITA ----------

export async function dsSetResolved(slug: string, value: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'resolved', slug, value }); return; }
  return setResolved(slug, value);
}
export async function dsSetMuted(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'muted', slug, value }); return; }
  return setMuted(slug, value);
}
export async function dsSetNote(slug: string, value: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'note', slug, value }); return; }
  return setNote(slug, value);
}
export async function dsSetAlert(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'alertar', slug, value }); return; }
  return setAlert(slug, value);
}
export async function dsSetAutonomo(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'autonomo', slug, value }); return; }
  return setAutonomo(slug, value);
}
export async function dsSetTypos(slug: string, value: boolean): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'typos', slug, value }); return; }
  return setTypos(slug, value);
}
export async function dsSetLatenciaMaxima(slug: string, value: number | null): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'latenciaMaxima', slug, value }); return; }
  return setLatenciaMaxima(slug, value);
}
export async function dsSetEtiquetas(slug: string, etiquetas: string[]): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/triage', { action: 'etiquetas', slug, value: etiquetas }); return; }
  return setEtiquetas(slug, etiquetas);
}

export async function dsSetAgentSeen(updates: Record<string, string>): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/agent-seen', { updates }); return; }
  return setAgentSeenMany(updates);
}

export interface SendOpts {
  humano?: boolean;
  slug?: string;
  /** Linha do envio quando não dá para derivar do slug (validada contra o registro). */
  linha?: string;
  typos?: boolean;
  umBalao?: boolean;
  /** Balões explícitos (um item = um balão, na ordem) — quem chama já decidiu a quebra. */
  baloes?: string[];
  urgencia?: 'agora' | 'normal' | 'calma';
  /** id de mensagem recebida a citar no 1º balão. */
  citar?: string;
  /** true = segura até a entrega terminar (formato v1). Default: ticket na hora. */
  aguardar?: boolean;
  /** Segundos que o agente já gastou desde que leu o chat (desconta da latência). */
  decorrido_s?: number;
  latenciaMaxima_s?: number;
  /** Quanto uma pessoa levaria para chegar a esta resposta (só uma fração vira espera). */
  tempoHumano_s?: number;
}

/**
 * Resultado de um envio humanizado. Por padrão vem um `ticket` (entrega
 * agendada, sai com latência humana); com `aguardar` vem o resultado final:
 * `cancelado` quando a entrega foi interrompida, `enviados` diz quantos
 * balões saíram, `baloes` é o total planejado.
 */
export interface SendResult {
  ticket?: string;
  previsao_s?: number;
  estado?: string;
  entregarEm?: string;
  regime?: string;
  /** Estimativa de quanto a entrega leva depois que começa a digitar (s). */
  duracao_s?: number;
  substituiu?: string;
  /** Do ticket substituído: quantos balões já tinham saído, e quais. */
  substituiu_enviados?: number;
  substituiu_baloes_enviados?: string[];
  /** Balões do pedido descartados por repetir mensagem recente da conta. */
  descartados?: string[];
  /** JID em que a entrega foi de fato agendada, e o pedido quando o WhatsApp corrigiu (ex.: nono dígito). */
  jid?: string;
  jid_corrigido_de?: string;
  cancelado: boolean;
  enviados?: number;
  baloes?: number;
  motivo?: string;
}

export interface EntregaResumo {
  ticket: string;
  jid: string;
  slug: string;
  estado: string;
  motivo: string | null;
  enviados: number;
  total: number;
  previsao_s: number;
  entregarEm: string;
  lerEm: string;
  regime: string;
  mensagensNovas: number;
  origem: string;
  /** Estimativa de duração da digitação (s) e quando ela começou (null se ainda agendado). */
  duracao_s?: number;
  iniciadoEm?: string | null;
}

export interface SendExtra {
  /** Cancelamento vindo de quem chama (o `extra.signal` da tool MCP). */
  signal?: AbortSignal;
}

/** Recusa do coletor com o status HTTP dele (4xx = pedido inválido, 5xx = falha). */
export class ErroColetor extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Teto de arquivo aceito pelo envio de mídia do MCP (mesmo teto do painel / send-media). */
export const TETO_MIDIA_BYTES = 64 * 1024 * 1024;

/** Recusa arquivo acima do teto antes de qualquer leitura/upload. Não existente local = remoto resolve. */
export function validarTamanhoMidia(path: string, teto: number = TETO_MIDIA_BYTES): void {
  if (!existsSync(path)) return;
  const tamanho = statSync(path).size;
  if (tamanho > teto) {
    const mb = (tamanho / (1024 * 1024)).toFixed(1);
    throw new Error(`arquivo maior que o teto de ${Math.round(teto / (1024 * 1024))} MB (${mb} MB)`);
  }
}

const TIMEOUT_CONTROLE_MS = 15_000;
const TIMEOUT_CONTROLE_AGUARDAR_MS = 15 * 60_000;
/** Envio de mídia: base 30s + 1s/MB (arquivo grande demora), com teto de 5min. */
const TIMEOUT_ENVIO_MIDIA_BASE_MS = 30_000;
const TIMEOUT_ENVIO_MIDIA_POR_MB_MS = 1_000;
const TIMEOUT_ENVIO_MIDIA_MAX_MS = 5 * 60_000;

/** Quanto esperar o `/send-media` local antes de desistir (proporcional ao tamanho do arquivo). */
export function timeoutEnvioMidiaMs(path: string | undefined): number {
  if (!path || !existsSync(path)) return TIMEOUT_ENVIO_MIDIA_BASE_MS;
  const mb = Math.ceil(statSync(path).size / (1024 * 1024));
  return Math.min(TIMEOUT_ENVIO_MIDIA_BASE_MS + mb * TIMEOUT_ENVIO_MIDIA_POR_MB_MS, TIMEOUT_ENVIO_MIDIA_MAX_MS);
}

/**
 * fetch ao control server local com timeout (o proxy /api/control usa os mesmos
 * 15s; envio com `aguardar` pode segurar até 15min). Timeout vira erro claro.
 */
async function fetchControle(
  url: string,
  init: RequestInit,
  opts: { timeoutMs?: number; sinal?: AbortSignal; acao: string },
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_CONTROLE_MS;
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = opts.sinal ? AbortSignal.any([opts.sinal, timeout]) : timeout;
  try {
    return await fetch(url, { ...init, signal });
  } catch (e) {
    if (opts.sinal?.aborted) throw e;
    if (timeout.aborted || (e instanceof Error && e.name === 'TimeoutError')) {
      throw new Error(`coletor não respondeu em ${Math.round(timeoutMs / 1000)}s (${opts.acao})`);
    }
    throw e;
  }
}

export async function dsSend(
  jid: string,
  text: string,
  opts: SendOpts = {},
  extra: SendExtra = {},
): Promise<SendResult> {
  let res: Response;
  if (mcpRemote()) {
    // No remoto quem resolve a linha é o painel (a chave viaja no slug).
    res = await cloudPost('/api/send', { jid, text, ...opts }, { signal: extra.signal });
  } else {
    const body = {
      ...opts,
      jid,
      text,
      slug: opts.slug ? slugPuroDoPedido(opts.slug) : opts.slug,
      linha: undefined,
    };
    res = await fetchControle(
      `${controlePara(opts)}/send`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      {
        timeoutMs: opts.aguardar ? TIMEOUT_CONTROLE_AGUARDAR_MS : TIMEOUT_CONTROLE_MS,
        sinal: extra.signal,
        acao: 'enviar',
      },
    );
  }
  const data = (await res.json()) as Record<string, unknown> & { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    const message = data.error ?? 'falha no envio';
    throw erroAntiFlood(res.status, data, message) ?? new ErroColetor(message, res.status);
  }
  const str = (k: string) => (typeof data[k] === 'string' ? { [k]: data[k] as string } : {});
  const num = (k: string) => (typeof data[k] === 'number' ? { [k]: data[k] as number } : {});
  const lista = (k: string) =>
    Array.isArray(data[k]) ? { [k]: (data[k] as unknown[]).filter((x): x is string => typeof x === 'string') } : {};
  return {
    cancelado: data.cancelado === true,
    ...str('ticket'),
    ...num('previsao_s'),
    ...num('duracao_s'),
    ...str('estado'),
    ...str('entregarEm'),
    ...str('regime'),
    ...str('substituiu'),
    ...num('substituiu_enviados'),
    ...lista('substituiu_baloes_enviados'),
    ...lista('descartados'),
    ...str('jid'),
    ...str('jid_corrigido_de'),
    ...num('enviados'),
    ...num('baloes'),
    ...str('motivo'),
  };
}

/** Estado de uma entrega humanizada por ticket ou por chat (null = nenhuma registrada). */
export async function dsStatusEntrega(ref: { jid?: string; ticket?: string; slug?: string; linha?: string }): Promise<EntregaResumo | null> {
  const q = ref.ticket ? `ticket=${encodeURIComponent(ref.ticket)}` : `jid=${encodeURIComponent(ref.jid ?? '')}`;
  let res: Response;
  if (mcpRemote()) {
    try {
      const extraQ = ref.slug ? `&slug=${encodeURIComponent(ref.slug)}` : ref.linha ? `&linha=${encodeURIComponent(ref.linha)}` : '';
      res = await cloudFetch(`/api/entregas?${q}${extraQ}`);
    } catch (e) {
      // cloudFetch lança em qualquer status ≠ 2xx; 404 aqui é "ticket desconhecido".
      if (e instanceof Error && /HTTP 404/.test(e.message)) return null;
      throw e;
    }
  } else {
    const controle = controlePara(ref);
    res = await fetchControle(
      ref.ticket
        ? `${controle}/entregas/${encodeURIComponent(ref.ticket)}`
        : `${controle}/entregas?jid=${encodeURIComponent(ref.jid ?? '')}`,
      {},
      { acao: 'consultar entrega' },
    );
  }
  if (res.status === 404) return null;
  const data = (await res.json()) as { ok?: boolean; error?: string; entrega?: EntregaResumo | null };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao consultar entrega');
  return data.entrega ?? null;
}

/** Cancela a entrega humanizada agendada ou em andamento (o que já saiu fica). */
export async function dsCancelarEnvio(
  ref: { jid?: string; ticket?: string; slug?: string; linha?: string },
): Promise<{ cancelado: boolean; ticket?: string; enviados?: number }> {
  const res = mcpRemote()
    ? await cloudPost('/api/cancelar-envio', ref)
    : await fetchControle(
        `${controlePara(ref)}/cancelar-envio`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(ref),
        },
        { acao: 'cancelar envio' },
      );
  const data = (await res.json()) as { ok?: boolean; error?: string; cancelado?: boolean; ticket?: string; enviados?: number };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao cancelar');
  return {
    cancelado: data.cancelado === true,
    ...(data.ticket ? { ticket: data.ticket } : {}),
    ...(typeof data.enviados === 'number' ? { enviados: data.enviados } : {}),
  };
}

/** Libera o envio automático num chat bloqueado pelo anti-flood ("todos" libera tudo; "__nenhum__" apenas lista). */
export async function dsLiberarAntiFlood(
  alvo: string,
  linha?: string,
): Promise<{ liberados: string[]; bloqueados: Array<{ jid: string; slug?: string; desde: number }> }> {
  const res = mcpRemote()
    ? await cloudPost('/api/anti-flood', { alvo, ...(linha ? { linha } : {}) })
    : await fetchControle(
        `${urlDeControleDoPedido(alvo.includes('--') ? alvo : undefined, linha)}/anti-flood/liberar`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ alvo }),
        },
        { acao: 'liberar anti-flood' },
      );
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    liberados?: string[];
    bloqueados?: Array<{ jid: string; slug?: string; desde: number }>;
  };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha ao liberar o anti-flood');
  return { liberados: data.liberados ?? [], bloqueados: data.bloqueados ?? [] };
}

/** Edita mensagem PRÓPRIA já enviada. */
export async function dsEditMessage(jid: string, msgId: string, texto: string, linha?: string): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/edit-message', { jid, msgId, text: texto, ...(linha ? { linha } : {}) }); return; }
  const res = await fetchControle(
    `${urlDeControleDoPedido(null, linha)}/edit`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jid, msgId, text: texto }),
    },
    { acao: 'editar' },
  );
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha na edição');
}

/** Reage (emoji) a uma mensagem; emoji vazio remove. */
export async function dsReact(
  jid: string,
  msgId: string,
  emoji: string,
  participant?: string,
  fromMe?: boolean,
  linha?: string,
): Promise<void> {
  const body = { jid, msgId, emoji, participant, fromMe, ...(linha ? { linha } : {}) };
  if (mcpRemote()) { await cloudPost('/api/react', body); return; }
  const res = await fetchControle(
    `${urlDeControleDoPedido(null, linha)}/react`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    },
    { acao: 'reagir' },
  );
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? 'falha na reação');
}

interface SendMediaArgs {
  jid: string;
  kind: string;
  path: string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
  slug?: string;
  linha?: string;
}
/**
 * Caminho que o `responder_midia` manda pro `dsSendMedia`. Só mídia de chat passa
 * (`midiaDeChatRelativa`): mediaPath relativo ou absoluto dentro de uma pasta de
 * mídia do DATA_DIR. `/etc/passwd`, `api-tokens.json`, `..` e dotfile são recusados
 * antes de qualquer leitura ou upload. Local: devolve o absoluto. Remoto: absoluto
 * só se o arquivo existir aqui (o `dsSendMedia` sobe os bytes); senão segue o
 * relativo, pra nuvem resolver no DATA_DIR dela (nunca o caminho do Mac).
 */
export function caminhoEnvioMidia(path: string, existe: (abs: string) => boolean = existsSync): string {
  const rel = midiaDeChatRelativa(path);
  const local = safeDataPath(rel);
  if (!mcpRemote()) return local;
  return existe(local) ? local : rel;
}

/**
 * Foto do `editar_perfil`: mesma allowlist do envio de mídia. Local: absoluto no
 * DATA_DIR (o coletor lê do disco). Remoto: o relativo, porque `/api/profile` da
 * nuvem não recebe bytes e o caminho do Mac não existe lá.
 */
export function caminhoFotoPerfil(path: string): string {
  const rel = midiaDeChatRelativa(path);
  return mcpRemote() ? rel : safeDataPath(rel);
}

export async function dsSendMedia(args: SendMediaArgs, extra: SendExtra = {}): Promise<void> {
  if (mcpRemote()) {
    // A nuvem não enxerga o disco local. Se o arquivo existe aqui (arquivo novo do
    // operador, ou mídia já baixada), sobe os BYTES via multipart (sem inflar em
    // base64/JSON — importante pra vídeo); senão encaminha o path como mediaPath
    // residente na nuvem (reenvio de mídia sincronizada).
    if (existsSync(args.path)) {
      const bytes = await readFile(args.path);
      const form = new FormData();
      form.set('jid', args.jid);
      form.set('kind', args.kind);
      if (args.slug) form.set('slug', args.slug);
      if (args.linha) form.set('linha', args.linha);
      if (args.caption) form.set('caption', args.caption);
      if (args.fileName) form.set('fileName', args.fileName);
      if (args.mimetype) form.set('mimetype', args.mimetype);
      const blob = new Blob([bytes], args.mimetype ? { type: args.mimetype } : {});
      form.set('file', blob, args.fileName ?? 'file');
      await cloudPostForm('/api/send-media-json', form, { signal: extra.signal });
      return;
    }
    await cloudPost('/api/send-media-json', args, { signal: extra.signal });
    return;
  }
  const res = await fetchControle(
    `${controlePara(args)}/send-media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...args, slug: args.slug ? slugPuroDoPedido(args.slug) : undefined, linha: undefined }),
    },
    {
      timeoutMs: timeoutEnvioMidiaMs(args.path),
      sinal: extra.signal,
      acao: 'enviar mídia',
    },
  ).catch((e: unknown) => {
    if (e instanceof Error && e.message.startsWith('coletor não respondeu em')) {
      throw new ErroColetor(
        `${e.message}: a entrega pode estar em andamento — confira no chat antes de reenviar`,
        504,
      );
    }
    throw e;
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    const message = data.error ?? 'falha no envio';
    throw erroAntiFlood(res.status, data, message) ?? new ErroColetor(message, res.status);
  }
}

interface PerfilArgs {
  name?: string;
  status?: string;
  picturePath?: string;
  linha?: string;
}
export async function dsEditarPerfil(args: PerfilArgs): Promise<void> {
  if (mcpRemote()) { await cloudPost('/api/profile', args); return; }
  const controle = controlePara(args);
  const fwd = async (rota: string, body: unknown): Promise<void> => {
    const token = process.env.CONTROL_TOKEN?.trim();
    const res = await fetchControle(
      `${controle}${rota}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      },
      { acao: 'editar perfil' },
    );
    const data = (await res.json()) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) throw new Error(data.error ?? `falha em ${rota}`);
  };
  if (args.name) await fwd('/profile/name', { name: args.name });
  if (args.status) await fwd('/profile/status', { status: args.status });
  if (args.picturePath) await fwd('/profile/picture', { path: args.picturePath });
}

export async function dsDashboard(): Promise<Dashboard> {
  if (mcpRemote()) return cloudJson('/api/dashboard');
  const { montarDashboardAtual } = await import('./dashboard-atual');
  return montarDashboardAtual();
}

export async function dsCaixaEntrada(opts: OpcoesCaixa = {}): Promise<CaixaEntrada> {
  if (mcpRemote()) {
    const q = new URLSearchParams();
    if (opts.todos) q.set('todos', '1');
    if (opts.desde) q.set('desde', opts.desde);
    if (opts.grupos?.length) q.set('grupos', opts.grupos.join(','));
    if (opts.dias) q.set('dias', String(opts.dias));
    return cloudJson(`/api/caixa/entrada?${q.toString()}`);
  }
  const { caixaDeEntrada } = await import('./caixa-de-entrada');
  return caixaDeEntrada(opts);
}

/** Skill de voz medida no histórico (remoto: o coletor da nuvem mede; local: mede aqui). */
export async function dsGerarVoz(opts: import('./voz/gerar').OpcoesVoz = {}): Promise<import('./voz/gerar').ResultadoVoz> {
  if (mcpRemote()) {
    const q = new URLSearchParams();
    if (opts.antes) q.set('antes', opts.antes);
    if (opts.trabalho?.length) q.set('trabalho', opts.trabalho.join(','));
    if (opts.pessoal?.length) q.set('pessoal', opts.pessoal.join(','));
    if (opts.minimo) q.set('minimo', String(opts.minimo));
    if (opts.nome) q.set('nome', opts.nome);
    return cloudJson(`/api/voz?${q.toString()}`);
  }
  const { gerarVoz } = await import('./voz/gerar');
  return gerarVoz(opts);
}

/** A agenda só existe na nuvem: o token do Google mora no volume do painel. */
function exigirNuvem(): void {
  if (!mcpRemote()) throw new Error('a agenda mora na nuvem: ligue WAC_MCP_REMOTE=1 com WAC_CLOUD_* configurado');
}

export async function dsAgendaEstado(): Promise<EstadoAgenda> {
  exigirNuvem();
  return (await (await cloudRequest('GET', '/api/agenda/estado')).json()) as EstadoAgenda;
}

export async function dsAgendaEventos(de: string, ate: string, agendas?: string[]): Promise<Evento[]> {
  exigirNuvem();
  const q = new URLSearchParams({ de, ate });
  if (agendas?.length) q.set('agendas', agendas.join(','));
  return (await (await cloudRequest('GET', `/api/agenda/eventos?${q}`)).json()) as Evento[];
}

export async function dsAgendaCriar(e: EntradaEvento): Promise<Evento> {
  exigirNuvem();
  return ((await (await cloudRequest('POST', '/api/agenda/eventos', e)).json()) as { evento: Evento }).evento;
}

export async function dsAgendaEditar(agenda: string, id: string, patch: PatchEvento): Promise<Evento> {
  exigirNuvem();
  const res = await cloudRequest('PATCH', '/api/agenda/eventos', { ...patch, agenda, id });
  return ((await res.json()) as { evento: Evento }).evento;
}

export async function dsAgendaApagar(agenda: string, id: string): Promise<void> {
  exigirNuvem();
  await cloudRequest('DELETE', `/api/agenda/eventos?${new URLSearchParams({ agenda, id })}`);
}
