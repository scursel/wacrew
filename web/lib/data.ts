import { createReadStream, type Dirent } from 'node:fs';
import { access, readdir, readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { createInterface } from 'node:readline';
import { ultimoGroupJid } from './caixa';
import { readGroupsConfig } from './config';
import { buildContacts, contatosDaConversa, type Contacts, displayNameOf, nomeDaDm, numberFromJid } from './contacts';
import { chaveDe, idDaLinhaPadrao, linhaPadrao, linhaPorId, linhasAtivas, separarChave, type Linha, type RegistroLinhas } from './linhas';
import { chatsFileDaLinha, dirDaLinha, registroDeLinhas, safeDataPathLinha } from './paths';
import { remetenteDaLinha } from './remetente';
import { canonicalSlug } from './resolve-grupo';
import { cachedByStat } from './file-cache';
import { readTriage } from './triage';

/** Espelha o MessageRecord gravado pelo coletor no messages.jsonl. */
export interface MessageRecord {
  id: string;
  timestamp: string;
  group: string;
  groupJid: string;
  sender: string;
  senderName: string;
  /** true se enviada pela própria conta (mensagens antigas podem não ter). */
  fromMe?: boolean;
  type:
    | 'text'
    | 'audio'
    | 'video'
    | 'image'
    | 'document'
    | 'sticker'
    | 'gif'
    | 'location'
    | 'contact'
    | 'poll'
    | 'event';
  text: string;
  quotedId?: string | null;
  quotedText: string | null;
  /** JID de quem escreveu a mensagem citada (reply), se houver. */
  quotedSender?: string | null;
  location?: { lat: number; lng: number; name?: string | null; address?: string | null };
  vcard?: string | null;
  contactName?: string | null;
  mediaPath: string | null;
  /** Marcador durável de mídia ainda pendente (gravado na hora pelo coletor). */
  mediaPendente?: MediaPendente;
  /** Só em mensagem da própria conta (ou de bot). Ver `Origem`. */
  origem?: Origem;
  /** Envio feito por uma pessoa no painel; `usuario` é o login dela. */
  ator?: 'painel';
  usuario?: string;
}

/**
 * De onde saiu uma mensagem da própria conta (o coletor decide na captura):
 * `coletor` = este processo enviou (MCP, painel, API de controle); `celular` =
 * aparelho principal; `web` = WhatsApp Web/Desktop; `ia_meta` = IA da Meta em
 * nome da conta. Mensagens antigas e recebidas não têm o campo.
 */
export type Origem = 'coletor' | 'celular' | 'web' | 'ia_meta';

interface ReactionRecord {
  targetId: string;
  emoji: string;
  reactor: string;
  reactorName: string;
  fromMe: boolean;
  timestamp: string;
}

export interface ReactionView {
  emoji: string;
  reactor: string;
  by: string;
  fromMe: boolean;
}

interface ReceiptRecord {
  targetId: string;
  status: 'sent' | 'delivered' | 'read';
  readBy: number;
  deliveredBy: number;
  /** JIDs de quem leu — ausente em registros antigos. */
  readByJids?: string[];
  /** JIDs de quem recebeu — ausente em registros antigos. */
  deliveredByJids?: string[];
  timestamp: string;
}

/** Entrega/leitura de uma mensagem própria (anexada só em fromMe). */
export interface ReceiptView {
  status: 'sent' | 'delivered' | 'read';
  /** Participantes que já leram (em grupo). 0 quando não disponível. */
  readBy: number;
  /** Participantes que já receberam. 0 quando não disponível. */
  deliveredBy: number;
  /**
   * Nomes resolvidos de quem leu. Array vazio quando não disponível (registros
   * antigos sem readByJids) — nesse caso o fallback é a contagem numérica.
   */
  readByNames: string[];
}

/** Definição de enquete persistida pelo coletor (polls.jsonl). Sem secret. */
interface PollRecord {
  pollMsgId: string;
  question: string;
  options: { name: string; hash: string }[];
  selectableCount: number;
  timestamp: string;
}

/** Voto de enquete persistido (poll-votes.jsonl). Dedup por (pollMsgId, voter). */
interface PollVoteRecord {
  pollMsgId: string;
  voter: string;
  voterName: string;
  selectedHashes: string[];
  timestamp: string;
}

/** Uma opção da enquete já apurada (contagem + nomes de quem votou). */
export interface PollOptionView {
  text: string;
  votes: number;
  /** Nomes resolvidos de quem votou nesta opção (best-effort). */
  voters: string[];
}

/** Enquete apurada, anexada à mensagem `type:'poll'` correspondente. */
export interface PollView {
  question: string;
  options: PollOptionView[];
  totalVotes: number;
  /** true se a enquete aceita marcar mais de uma opção (selectableCount != 1). */
  multiSelect: boolean;
  /** true se a própria conta votou (algum voto de fromMe). */
  youVoted: boolean;
}

/** Chamada apurada (calls.jsonl), virada item de timeline. */
interface CallRecord {
  callId: string;
  from: string;
  fromName: string;
  isVideo: boolean;
  isGroup: boolean;
  status: string;
  outcome: 'missed' | 'accepted' | 'rejected' | 'ongoing';
  timestamp: string;
}

export interface MediaPendente {
  kind: 'audio' | 'video' | 'image' | 'document' | 'sticker' | 'gif';
  mimetype: string | null;
  fileExtension: string;
  fileName: string;
  tentativas: number;
}

/** Overlay de mídia (media.jsonl) — último por targetId vence. */
interface MediaOverlay {
  targetId: string;
  mediaPath: string;
}

/** Edição persistida (edits.jsonl) — última por targetId vence. */
interface EditRecord {
  targetId: string;
  newText: string;
  timestamp: string;
}

/** Revogação persistida (deletes.jsonl) — qualquer linha marca como apagada. */
interface DeleteRecord {
  targetId: string;
  by: string | null;
  timestamp: string;
}

/** Chamada virada item de timeline (anexada a `MessageView` quando type==='call'). */
export interface CallView {
  /** Desfecho derivado para a UI. */
  outcome: 'missed' | 'accepted' | 'rejected' | 'ongoing';
  isVideo: boolean;
  isGroup: boolean;
  /** Nome de quem ligou (best-effort, resolvido pelo mapa de contatos). */
  fromName: string;
}

/**
 * Mensagem enriquecida com transcrição, reações e (se fromMe) receipt.
 * `type` estende o do registro com `'call'` — um item sintético de sistema
 * (não vem do messages.jsonl, é montado a partir do calls.jsonl na leitura).
 */
export interface MessageView extends Omit<MessageRecord, 'type'> {
  type: MessageRecord['type'] | 'call';
  transcript: string | null;
  reactions: ReactionView[];
  /** Status de entrega/leitura; presente só em mensagens fromMe com receipt. */
  receipt: ReceiptView | null;
  /** Apuração da enquete; presente só em mensagens `type:'poll'`. */
  poll: PollView | null;
  /** Dados da chamada; presente só em itens sintéticos `type:'call'`. */
  call?: CallView | null;
  /** true se a mensagem foi editada pelo autor (texto já é o novo). */
  edited?: boolean;
  /** true se a mensagem foi apagada ("para todos") — conteúdo escondido na UI. */
  deleted?: boolean;
}

export interface GroupSummary {
  slug: string;
  /** Linha de WhatsApp da conversa (multi-linha, fatia 1). Ausente em resumos antigos/montados à mão = padrão. */
  linha?: string;
  /** Chave completa da conversa: `<slug>` na padrão, `<linha>--<slug>` nas demais. */
  chave?: string;
  name: string;
  messageCount: number;
  lastTimestamp: string | null;
  /** Caminho relativo (p/ /api/media/...) da foto do grupo, se houver. */
  avatarPath: string | null;
  /** Prévia da última mensagem ("Fulano: texto" / "Você: [áudio]"). */
  lastPreview: string | null;
  /**
   * Carimbo de quem escreveu a última mensagem, quando é da própria conta.
   * A prévia acima achata todo envio próprio como "Você" (o resumo não sabe
   * quem lê): com o carimbo, a Caixa aplica a autoria de quem olha
   * (ver `previaPorLeitor` em caixa-dados).
   */
  lastAuthor?: Pick<MessageRecord, 'fromMe' | 'ator' | 'usuario' | 'origem'> | null;
  /** Mensagens não-lidas (de terceiros) desde a última visita (lastSeen). */
  unread: number;
  /** true se o chat está fixado no topo pelo usuário. */
  pinned?: boolean;
  /** Timestamp unix de quando foi fixado (para ordenar fixados entre si). */
  pinnedAt?: number | null;
  /** true se notificações estão silenciadas. */
  muted?: boolean;
  /** true se o chat está arquivado. */
  archived?: boolean;
  /** Última atividade segundo o WhatsApp (unix s), se conhecida. */
  lastActivity?: number | null;
  /**
   * Grupo com captura ligada e nenhuma mensagem salva ainda: quando a captura começou
   * (ISO, pela pasta que o coletor cria), para ele aparecer na lista na hora certa.
   */
  capturaDesde?: string | null;
  /** Destino registrado nesta linha. Sem mensagens, vem do groups.config da linha. */
  jid?: string;
  /** Etiquetas do chat (empresa/contrato/pessoal) definidas na triagem. */
  etiquetas?: string[];
}

/** Chave completa de um resumo (propagada por listGroups; recalcula se ausente). */
export function chaveDoGrupo(
  g: Pick<GroupSummary, 'slug' | 'linha' | 'chave'>,
  registro: RegistroLinhas = registroDeLinhas(),
): string {
  return g.chave ?? chaveDe(g.linha ?? idDaLinhaPadrao(registro), g.slug, registro);
}

/** Caminho relativo exibido (avatar/mídia): prefixado com o dataDir da linha, exceto na padrão. */
function caminhoRelativoNaLinha(linha: Linha, slug: string, resto: string): string {
  return linha.dataDir === '.' ? `${slug}/${resto}` : `${linha.dataDir}/${slug}/${resto}`;
}

function caminhoMediaNaLinha(linha: Linha, mediaPath: string): string {
  return linha.dataDir === '.' ? mediaPath : `${linha.dataDir}/${mediaPath}`;
}

/**
 * Resolve uma entrada de conversa para `{linha, slug}`: chave composta
 * conhecida vence; slug puro cai na linha de contexto (irmãos de DM passam
 * slugs puros da MESMA linha da conversa principal).
 */
function entradaDaConversa(
  entrada: string,
  linhaContexto: string,
  registro: RegistroLinhas = registroDeLinhas(),
): { linha: string; slug: string } {
  const idx = entrada.indexOf('--');
  if (idx > 0) {
    const prefixo = entrada.slice(0, idx);
    if (prefixo === idDaLinhaPadrao(registro) || linhaPorId(prefixo, registro)) {
      return { linha: prefixo, slug: entrada.slice(idx + 2) };
    }
  }
  return { linha: linhaContexto, slug: entrada };
}

/** Linha (registro completo) de um id, caindo para a padrão se desconhecido. */
function linhaConhecida(id: string, registro: RegistroLinhas): Linha {
  return linhaPorId(id, registro) ?? linhaPadrao(registro);
}

const TYPE_LABEL: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  gif: "GIF",
  document: "documento",
  sticker: "figurinha",
  location: "localização",
  contact: "contato",
  poll: "enquete",
  event: "evento",
};

/** Lista e conversa aberta usam a mesma agenda e o mesmo título. */
function nomeEPrevia(linha: string, slug: string, records: MessageRecord[], contacts: Contacts) {
  const last = records.at(-1);
  const raw = conversationName(slug, last?.group ?? slug, records);
  const dm = slug.startsWith('dm-');
  const name = dm ? nomeDaDm(contacts, linha, slug.slice(3), raw === slug ? '' : raw) : raw;
  if (!last) return { name, lastPreview: null, lastAuthor: null };
  const who = last.fromMe ? 'Você' : dm ? name : displayNameOf(contacts, last.senderName, numberFromJid(last.sender));
  const body = last.text?.trim() || (last.type !== 'text' ? `[${TYPE_LABEL[last.type] ?? last.type}]` : '');
  return {
    name,
    lastPreview: body ? `${who}: ${body}` : who,
    lastAuthor: last.fromMe ? { fromMe: true, ator: last.ator, usuario: last.usuario, origem: last.origem } : null,
  };
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function parseJsonl(raw: string): MessageRecord[] {
  const out: MessageRecord[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const rec = JSON.parse(trimmed) as MessageRecord;
      const sender = remetenteDaLinha(rec);
      if (sender) rec.sender = sender;
      out.push(rec);
    } catch {
      // linha corrompida (ex.: escrita parcial concorrente) — ignora
    }
  }
  // O coletor grava por chegada. Backfills podem anexar mensagens antigas ao fim.
  return out.sort((a, b) => (a.timestamp ?? '').localeCompare(b.timestamp ?? ''));
}

/**
 * Caminho do sidecar de transcrição para uma mídia. Aceita a chave completa
 * ou o slug puro (padrão): resolve dentro do DATA_DIR da linha da conversa.
 */
export function transcriptPathFor(chaveOuSlug: string, mediaPath: string): string {
  const { linha, slug } = entradaDaConversa(chaveOuSlug, idDaLinhaPadrao(registroDeLinhas()));
  // Mídia do coletor é `${groupSlug}/${kind}/${fileName}`: quando o overlay veio
  // de um irmão (DM), a transcrição mora na pasta do PRÓPRIO grupo da mídia.
  const partes = mediaPath.split('/');
  const slugMidia = partes.length >= 3 ? partes[0] : '';
  const slugTrans =
    slugMidia && slugMidia !== '.' && slugMidia !== '..' && !slugMidia.includes('\\')
      ? slugMidia
      : slug;
  return safeDataPathLinha(linha, slugTrans, 'transcripts', `${basename(mediaPath)}.txt`);
}

async function readTranscript(chaveOuSlug: string, mediaPath: string | null): Promise<string | null> {
  if (!mediaPath) return null;
  try {
    const path = transcriptPathFor(chaveOuSlug, mediaPath);
    if (!(await exists(path))) return null;
    return (await readFile(path, 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

/**
 * Nome de exibição da conversa. Para DMs (slug `dm-<id>`), o `group`/título do parceiro
 * só vem certo nas mensagens RECEBIDAS (as minhas gravam o id cru); então pega o
 * `senderName` da última mensagem recebida ("Maria Clara"). Senão usa o fallback.
 */
export function conversationName(
  chaveOuSlug: string,
  fallback: string,
  msgs: ReadonlyArray<{ fromMe?: boolean; senderName?: string }>,
): string {
  // Aceita chave composta (`oficina--dm-...`): o teste de DM é sobre o slug puro.
  const { slug } = entradaDaConversa(chaveOuSlug, idDaLinhaPadrao(registroDeLinhas()));
  if (!slug.startsWith('dm-')) return fallback;
  let cru: string | null = null;
  for (let i = msgs.length - 1; i >= 0; i--) {
    const m = msgs[i];
    if (m.fromMe || !m.senderName || m.senderName === 'Você') continue;
    // Prefere um nome legível; id numérico/"desconhecido" fica de reserva.
    if (m.senderName !== 'desconhecido' && !/^\d{6,}$/.test(m.senderName)) return m.senderName;
    cru ??= m.senderName;
  }
  return cru ?? fallback;
}

/** Formato do sidecar `.chats.json` escrito pelo coletor. */
interface ChatStateEntry {
  pinned: boolean;
  pinnedAt: number | null;
  muted: boolean;
  archived: boolean;
  markedAsUnread: boolean;
  /** Última atividade segundo o WhatsApp (unix s) — detector de "desatualizado". */
  lastActivity?: number | null;
}

interface ChatStateSidecar {
  version: 1;
  updatedAt: string;
  chats: Record<string, ChatStateEntry>;
}

/**
 * Lê o sidecar `.chats.json` do coletor de CADA linha e funde num mapa por
 * chave completa (dentro do arquivo a chave é o slug puro daquela linha).
 * Tolerante a ausência: linha sem arquivo contribui com nada.
 */
async function readChatStates(
  registro: RegistroLinhas = registroDeLinhas(),
  linhaId?: string,
): Promise<Record<string, ChatStateEntry>> {
  const porChave: Record<string, ChatStateEntry> = {};
  for (const linha of linhasAtivas(registro).filter((l) => !linhaId || l.id === linhaId)) {
    try {
      const raw = await readFile(chatsFileDaLinha(linha.id), 'utf8');
      const parsed = JSON.parse(raw) as ChatStateSidecar;
      for (const [slug, entry] of Object.entries(parsed?.chats ?? {})) {
        porChave[chaveDe(linha.id, slug, registro)] = entry;
      }
    } catch {
      // Arquivo ausente (coletor antigo) ou corrompido — tolera silenciosamente.
    }
  }
  return porChave;
}

function jidDoResumo(slug: string, registros: MessageRecord[]) {
  const jid = ultimoGroupJid(registros);
  if (!jid) return undefined;
  const compativel = slug.startsWith('dm-') ? /@(lid|s\.whatsapp\.net)$/.test(jid) : jid.endsWith('@g.us');
  return compativel ? jid : undefined;
}

/**
 * Lista os grupos coletados: uma pasta por conversa no DATA_DIR de CADA
 * linha ativa. Slugs iguais em linhas diferentes são conversas distintas
 * (marcadas com `linha`/`chave`); a pasta `linhas/` da padrão nunca é
 * varrida como conversa. Sem registro, a varredura é a de hoje (1 linha).
 */
export async function listGroups(opts: { lastSeen?: Record<string, string> } = {}): Promise<GroupSummary[]> {
  const registro = registroDeLinhas();
  const ativas = linhasAtivas(registro);
  if (ativas.length === 0) return [];
  const groups: GroupSummary[] = [];
  const [{ lastSeen, etiquetas }, chatStates, contacts, configsPorLinha] = await Promise.all([
    readTriage(),
    readChatStates(registro),
    buildContacts(),
    Promise.all(ativas.map(async (linha) => ({ linha, config: await readGroupsConfig(linha.id) }))),
  ]);
  const vistosPorChave = opts.lastSeen ?? lastSeen;

  // Enumera as pastas-conversa de cada linha (a padrão pula `linhas/`).
  const entradas: Array<{ linha: Linha; slug: string }> = [];
  for (const linha of ativas) {
    let entries: Dirent[];
    try {
      entries = await readdir(dirDaLinha(linha.id, registro), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      // F12: `linhas/` só é excluída quando há linha não-padrão (senão pode ser conversa legada).
      if (linha.padrao && entry.name === 'linhas' && ativas.some((l) => !l.padrao)) continue;
      entradas.push({ linha, slug: entry.name });
    }
  }

  // Paralelo + cache por mtime: o caminho quente vira um stat() por chat;
  // o parse do jsonl só roda pra arquivo que mudou desde a última leitura.
  const summaries = await Promise.all(
    entradas.map(async ({ linha, slug }): Promise<GroupSummary | null> => {
    const chave = chaveDe(linha.id, slug, registro);
    const jsonlPath = safeDataPathLinha(linha.id, slug, 'messages.jsonl');

    const records = await cachedByStat(jsonlPath, parseJsonl);
    // Arquivo vazio ou só com linhas inválidas não é histórico: vale o mesmo
    // caminho de ausente (a config pode readicionar o monitorado sem mensagens).
    if (!records?.length) return null;
    const last = records.at(-1);
    const hasAvatar = await exists(safeDataPathLinha(linha.id, slug, 'avatar.jpg'));
    const seen = vistosPorChave[chave];
    const unread = contarNaoLidas(records, seen);

    const state = chatStates[chave];
    return {
      slug,
      linha: linha.id,
      chave,
      jid: jidDoResumo(slug, records),
      ...nomeEPrevia(linha.id, slug, records, contacts),
      messageCount: records.length,
      lastTimestamp: last?.timestamp ?? null,
      avatarPath: hasAvatar ? caminhoRelativoNaLinha(linha, slug, 'avatar.jpg') : null,
      unread,
      pinned: state?.pinned ?? false,
      pinnedAt: state?.pinnedAt ?? null,
      muted: state?.muted ?? false,
      archived: state?.archived ?? false,
      lastActivity: state?.lastActivity ?? null,
      etiquetas: etiquetas[chave] ?? [],
    };
    }),
  );
  groups.push(...summaries.filter((g): g is GroupSummary => g !== null));
  groups.push(...(await monitoradosSemMensagem(configsPorLinha, new Set(groups.map((g) => g.chave ?? g.slug)), chatStates, etiquetas, registro)));

  // Ordenação: fixados no topo (por pinnedAt desc, depois por recência), depois
  // ativos por recência, arquivados por último.
  groups.sort((a, b) => {
    const aPin = a.pinned ? 1 : 0;
    const bPin = b.pinned ? 1 : 0;
    const aArc = a.archived ? 1 : 0;
    const bArc = b.archived ? 1 : 0;

    // Arquivados sempre depois dos não-arquivados.
    if (aArc !== bArc) return aArc - bArc;

    // Dentro dos fixados: por pinnedAt descrescente (mais recentemente fixado primeiro).
    if (aPin !== bPin) return bPin - aPin;
    if (aPin && bPin) {
      const pa = a.pinnedAt ?? 0;
      const pb = b.pinnedAt ?? 0;
      if (pa !== pb) return pb - pa;
    }

    // Demais: mais recentes primeiro (grupo ainda vazio entra pela hora em que a captura começou).
    return (b.lastTimestamp ?? b.capturaDesde ?? '').localeCompare(a.lastTimestamp ?? a.capturaDesde ?? '');
  });
  return groups;
}

/** Não lidas desde `seen`: registros vêm ordenados por timestamp, então conta de trás para frente e para no corte. */
function contarNaoLidas(records: MessageRecord[], seen: string | undefined): number {
  if (!seen) return 0;
  let n = 0;
  for (let i = records.length - 1; i >= 0; i--) {
    const r = records[i];
    if (!r || !(r.timestamp > seen)) break;
    if (!r.fromMe) n += 1;
  }
  return n;
}

export const PREVIA_CAPTURA_VAZIA = 'Captura ligada, ainda sem mensagens';

/**
 * Grupo que acabou de ter a captura ligada não tem messages.jsonl até alguém escrever:
 * sem isto ele some da lista e parece que ligar não funcionou. Entra vazio, com a hora
 * da pasta que o coletor cria (sem pasta, não há hora confiável e ele vai pro fim).
 */
async function monitoradosSemMensagem(
  gruposPorLinha: Array<{ linha: Linha; config: Awaited<ReturnType<typeof readGroupsConfig>> }>,
  jaListados: Set<string>,
  chatStates: Awaited<ReturnType<typeof readChatStates>>,
  etiquetas: Record<string, string[]>,
  registro: RegistroLinhas,
): Promise<GroupSummary[]> {
  const vistos = new Set<string>();
  const out: GroupSummary[] = [];
  for (const { linha, config: gruposConfig } of gruposPorLinha) {
  for (const g of gruposConfig) {
    if (!g.watch) continue;
    const slug = canonicalSlug(g);
    const chave = chaveDe(linha.id, slug, registro);
    // Slug vem do arquivo de config: só um nome de pasta simples, nunca caminho nem oculto.
    if (!slug || /[/\\]/.test(slug) || slug.startsWith('.') || jaListados.has(chave) || vistos.has(chave)) continue;
    vistos.add(chave);
    const resumo = await resumoDeMonitoradoSemMensagem(g, linha, chatStates, etiquetas, registro);
    if (resumo) out.push(resumo);
  }
  }
  return out;
}

/** Resumo de UM grupo monitorado na config, sem messages.jsonl (o mesmo objeto que `monitoradosSemMensagem` monta na lista). */
async function resumoDeMonitoradoSemMensagem(
  g: { id: string; name: string },
  linha: Linha,
  chatStates: Awaited<ReturnType<typeof readChatStates>>,
  etiquetas: Record<string, string[]>,
  registro: RegistroLinhas,
): Promise<GroupSummary | null> {
  const slug = canonicalSlug(g);
  const chave = chaveDe(linha.id, slug, registro);
  if (!slug || /[/\\]/.test(slug) || slug.startsWith('.')) return null;
  let dir: string;
  try {
    dir = safeDataPathLinha(linha.id, slug);
  } catch {
    return null;
  }
  const pasta = await stat(dir).catch(() => null);
  const hasAvatar = pasta ? await exists(safeDataPathLinha(linha.id, slug, 'avatar.jpg')) : false;
  const state = chatStates[chave];
  return {
    slug,
    linha: linha.id,
    chave,
    name: g.name,
    messageCount: 0,
    lastTimestamp: null,
    capturaDesde: pasta?.isDirectory() ? pasta.mtime.toISOString() : null,
    ...(g.id.endsWith('@g.us') ? { jid: g.id } : {}),
    avatarPath: hasAvatar ? caminhoRelativoNaLinha(linha, slug, 'avatar.jpg') : null,
    lastPreview: PREVIA_CAPTURA_VAZIA,
    unread: 0,
    pinned: state?.pinned ?? false,
    pinnedAt: state?.pinnedAt ?? null,
    muted: state?.muted ?? false,
    archived: state?.archived ?? false,
    lastActivity: state?.lastActivity ?? null,
    etiquetas: etiquetas[chave] ?? [],
  };
}

/**
 * Resumo de UMA conversa, sem varrer as demais (etapa 2 do plano de latência):
 * lê só o messages.jsonl dela (cache por stat), o sidecar de contatos da linha,
 * o `.chats.json` da linha e a triagem. O resultado é o mesmo objeto que
 * `listGroups` montaria para esta chave — inclusive o grupo monitorado ainda
 * sem mensagens (via config da linha) e `null` para chave que a lista não teria.
 * Nome/prévia de DM saem dos registros dela + sidecar (`contatosDaConversa`),
 * sem depender do índice global de todos os históricos.
 */
export async function resumoDoGrupo(
  chaveOuSlug: string,
  opts: { lastSeen?: Record<string, string> } = {},
): Promise<GroupSummary | null> {
  const registro = registroDeLinhas();
  const { linha: linhaId, slug } = entradaDaConversa(chaveOuSlug, idDaLinhaPadrao(registro), registro);
  const linha = linhaConhecida(linhaId, registro);
  const chave = chaveDe(linha.id, slug, registro);
  const [triage, chatStates] = await Promise.all([readTriage(), readChatStates(registro, linha.id)]);
  const etiquetas = triage.etiquetas;
  const seen = (opts.lastSeen ?? triage.lastSeen)[chave];

  const records = await cachedByStat(safeDataPathLinha(linha.id, slug, 'messages.jsonl'), parseJsonl);
  // Vazio ou só inválido conta como ausente: sem histórico válido não há resumo
  // (a não ser o monitorado da config, que entra pelo caminho abaixo).
  if (!records?.length) {
    const config = await readGroupsConfig(linha.id).catch(() => []);
    const entrada = config.find((g) => g.watch && canonicalSlug(g) === slug);
    return entrada ? resumoDeMonitoradoSemMensagem(entrada, linha, chatStates, etiquetas, registro) : null;
  }

  const contacts = await contatosDaConversa(linha.id, records);
  const last = records.at(-1);
  const hasAvatar = await exists(safeDataPathLinha(linha.id, slug, 'avatar.jpg'));
  const state = chatStates[chave];
  return {
    slug,
    linha: linha.id,
    chave,
    jid: jidDoResumo(slug, records),
    ...nomeEPrevia(linha.id, slug, records, contacts),
    messageCount: records.length,
    lastTimestamp: last?.timestamp ?? null,
    avatarPath: hasAvatar ? caminhoRelativoNaLinha(linha, slug, 'avatar.jpg') : null,
    unread: contarNaoLidas(records, seen),
    pinned: state?.pinned ?? false,
    pinnedAt: state?.pinnedAt ?? null,
    muted: state?.muted ?? false,
    archived: state?.archived ?? false,
    lastActivity: state?.lastActivity ?? null,
    etiquetas: etiquetas[chave] ?? [],
  };
}

/**
 * Caminho de um sidecar de conversa: a entrada pode ser chave completa ou
 * slug puro de um irmão de DM — slug puro resolve na linha de contexto.
 */
function caminhoSidecar(entrada: string, linhaContexto: string, ...resto: string[]): string {
  const { linha, slug } = entradaDaConversa(entrada, linhaContexto);
  return safeDataPathLinha(linha, slug, ...resto);
}

/** Lê reações do grupo (ou irmãos de DM) e agrupa por mensagem-alvo (última por reagente vence). */
async function readReactions(slugs: string | string[], linhaContexto: string): Promise<Map<string, ReactionView[]>> {
  const lista = Array.isArray(slugs) ? slugs : [slugs];
  const byTarget = new Map<string, ReactionView[]>();
  // dedup por (alvo, reagente): a última linha vence (cobre troca/remoção).
  const latest = new Map<string, ReactionRecord>();
  for (const slug of lista) {
    const path = caminhoSidecar(slug, linhaContexto, 'reactions.jsonl');
    if (!(await exists(path))) continue;
    // Em streaming: em grupo grande o arquivo passa do teto de string do Node (~2 GB).
    const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of linhas) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const r = JSON.parse(trimmed) as ReactionRecord;
        const key = `${r.targetId}|${r.reactor}`;
        const prev = latest.get(key);
        if (!prev || (r.timestamp ?? '') >= (prev.timestamp ?? '')) latest.set(key, r);
      } catch {
        // linha corrompida
      }
    }
  }
  for (const r of latest.values()) {
    if (!r.emoji) continue; // reação removida
    const list = byTarget.get(r.targetId) ?? [];
    list.push({ emoji: r.emoji, reactor: r.reactor, by: r.reactorName, fromMe: r.fromMe });
    byTarget.set(r.targetId, list);
  }
  return byTarget;
}

const RECEIPT_RANK: Record<string, number> = { sent: 1, delivered: 2, read: 3, played: 4 };

/** Lê receipts do grupo (ou irmãos de DM), dedup por targetId (status mais avançado vence). */
async function readReceipts(
  slugs: string | string[],
  contacts: Awaited<ReturnType<typeof buildContacts>>,
  linhaContexto: string,
): Promise<Map<string, ReceiptView>> {
  const lista = Array.isArray(slugs) ? slugs : [slugs];
  const byTarget = new Map<string, ReceiptView>();
  for (const slug of lista) {
    const path = caminhoSidecar(slug, linhaContexto, 'receipts.jsonl');
    if (!(await exists(path))) continue;

    // Em streaming: em grupo grande o arquivo passa do teto de string do Node (~2 GB).
    const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of linhas) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const r = JSON.parse(trimmed) as ReceiptRecord;

        // Resolve JIDs (que costumam ser LIDs em grupo) para nomes via o mapa
        // enriquecido pelo sidecar, filtrando a própria conta ("você"). Cobre quem
        // só leu (não postou): o sidecar mapeia o LID -> nome/telefone.
        const jids: string[] = r.readByJids ?? [];
        const readByNames = jids
          .map((id) => {
            const num = numberFromJid(id);
            if (contacts.ownIds.has(num)) return null; // filtra "você"
            const name = contacts.names.get(num);
            if (name && name !== num) return name;
            // Sem nome conhecido: mostra o telefone real se o sidecar souber,
            // senão o id cru (LID) como último recurso.
            const phone = contacts.phones.get(num);
            return phone ? `+${phone}` : num;
          })
          .filter((n): n is string => n !== null);

        const prev = byTarget.get(r.targetId);
        const rankPrev = prev ? (RECEIPT_RANK[prev.status] ?? 0) : 0;
        const rankCur = RECEIPT_RANK[r.status] ?? 0;
        if (!prev || rankCur >= rankPrev) {
          byTarget.set(r.targetId, {
            status: r.status,
            readBy: r.readBy ?? 0,
            deliveredBy: r.deliveredBy ?? 0,
            readByNames,
          });
        }
      } catch {
        // linha corrompida
      }
    }
  }
  return byTarget;
}

/**
 * Lê enquetes (polls.jsonl) e votos (poll-votes.jsonl) de um grupo e apura por
 * opção. A apuração é IDEMPOTENTE/re-voto: para cada (enquete, eleitor) só o
 * ÚLTIMO voto conta (append-only no disco, last-wins aqui). Mapeia o hash da
 * opção -> contagem + nomes. Retorna um Map por pollMsgId pronto p/ anexar.
 */
async function readPolls(
  chaveOuSlug: string,
  contacts: Awaited<ReturnType<typeof buildContacts>>,
): Promise<Map<string, PollView>> {
  const out = new Map<string, PollView>();
  const padraoId = idDaLinhaPadrao(registroDeLinhas());
  const pollsPath = caminhoSidecar(chaveOuSlug, padraoId, 'polls.jsonl');
  if (!(await exists(pollsPath))) return out;

  // Definições (última por id vence — re-registro é inofensivo).
  const defs = new Map<string, PollRecord>();
  for (const line of (await readFile(pollsPath, 'utf8')).split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const p = JSON.parse(trimmed) as PollRecord;
      if (p.pollMsgId) defs.set(p.pollMsgId, p);
    } catch {
      // linha corrompida
    }
  }
  if (defs.size === 0) return out;

  // Votos: último voto por (enquete, eleitor) vence — cobre re-voto/troca.
  const latestVote = new Map<string, PollVoteRecord>();
  const votesPath = caminhoSidecar(chaveOuSlug, padraoId, 'poll-votes.jsonl');
  if (await exists(votesPath)) {
    for (const line of (await readFile(votesPath, 'utf8')).split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const v = JSON.parse(trimmed) as PollVoteRecord;
        if (v.pollMsgId && v.voter) latestVote.set(`${v.pollMsgId}|${v.voter}`, v);
      } catch {
        // linha corrompida
      }
    }
  }

  for (const [pollMsgId, def] of defs) {
    // Acumulador por hash de opção (mantém a ordem original das opções).
    const byHash = new Map<string, { text: string; voters: string[] }>();
    for (const o of def.options) byHash.set(o.hash, { text: o.name, voters: [] });
    let total = 0;
    let youVoted = false;

    for (const v of latestVote.values()) {
      if (v.pollMsgId !== pollMsgId) continue;
      if (v.selectedHashes.length === 0) continue; // voto retirado (re-voto vazio)
      const num = numberFromJid(v.voter);
      const isMine = contacts.ownIds.has(num);
      if (isMine) youVoted = true;
      const name = isMine
        ? 'Você'
        : contacts.names.get(num) && contacts.names.get(num) !== num
          ? (contacts.names.get(num) as string)
          : v.voterName || num;
      let counted = false;
      for (const hash of v.selectedHashes) {
        const slot = byHash.get(hash);
        if (!slot) continue; // hash desconhecido (opção fora da definição)
        slot.voters.push(name);
        counted = true;
      }
      if (counted) total += 1; // total = eleitores, não somatório de marcações
    }

    out.set(pollMsgId, {
      question: def.question,
      options: [...byHash.values()].map((o) => ({
        text: o.text,
        votes: o.voters.length,
        voters: o.voters,
      })),
      totalVotes: total,
      multiSelect: def.selectableCount !== 1,
      youVoted,
    });
  }
  return out;
}

/**
 * Lê edições (edits.jsonl) — última por targetId vence (uma msg pode ser
 * editada várias vezes). Aplicado na LEITURA: o messages.jsonl é append-only,
 * então a edição vive no sidecar e troca o texto + marca "editada" aqui.
 */
async function readEdits(slugs: string | string[], linhaContexto: string): Promise<Map<string, EditRecord>> {
  const lista = Array.isArray(slugs) ? slugs : [slugs];
  const byTarget = new Map<string, EditRecord>();
  for (const slug of lista) {
    const path = caminhoSidecar(slug, linhaContexto, 'edits.jsonl');
    if (!(await exists(path))) continue;
    // Em streaming: em grupo grande o arquivo passa do teto de string do Node (~2 GB).
    const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of linhas) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const e = JSON.parse(trimmed) as EditRecord;
        if (e.targetId) {
          const prev = byTarget.get(e.targetId);
          if (!prev || (e.timestamp ?? '') >= (prev.timestamp ?? '')) byTarget.set(e.targetId, e);
        }
      } catch {
        // linha corrompida
      }
    }
  }
  return byTarget;
}

/** Lê overlays de mídia (media.jsonl) — último por targetId vence. */
async function readMediaOverlays(
  slugs: string | string[],
  linhaContexto: string,
): Promise<Map<string, string>> {
  const lista = Array.isArray(slugs) ? slugs : [slugs];
  const byTarget = new Map<string, string>();
  for (const slug of lista) {
    const path = caminhoSidecar(slug, linhaContexto, 'media.jsonl');
    if (!(await exists(path))) continue;
    const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of linhas) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const o = JSON.parse(trimmed) as MediaOverlay;
        if (o.targetId && typeof o.mediaPath === 'string' && o.mediaPath) {
          byTarget.set(o.targetId, o.mediaPath);
        }
      } catch {
        // linha corrompida
      }
    }
  }
  return byTarget;
}

/** Lê revogações (deletes.jsonl) — presença do targetId basta p/ marcar apagada. */
async function readDeletes(slugs: string | string[], linhaContexto: string): Promise<Set<string>> {
  const lista = Array.isArray(slugs) ? slugs : [slugs];
  const ids = new Set<string>();
  for (const slug of lista) {
    const path = caminhoSidecar(slug, linhaContexto, 'deletes.jsonl');
    if (!(await exists(path))) continue;
    // Em streaming: em grupo grande o arquivo passa do teto de string do Node (~2 GB).
    const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
    for await (const line of linhas) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const d = JSON.parse(trimmed) as DeleteRecord;
        if (d.targetId) ids.add(d.targetId);
      } catch {
        // linha corrompida
      }
    }
  }
  return ids;
}

/**
 * Lê chamadas (calls.jsonl) e dedup por callId — o status evolui ao longo da
 * chamada (append-only), então a ÚLTIMA linha de cada callId vence. Vira um
 * item sintético de timeline (`type:'call'`) ordenável junto das mensagens.
 */
async function readCalls(
  chaveOuSlug: string,
  contacts: Awaited<ReturnType<typeof buildContacts>>,
): Promise<MessageView[]> {
  const path = caminhoSidecar(chaveOuSlug, idDaLinhaPadrao(registroDeLinhas()), 'calls.jsonl');
  if (!(await exists(path))) return [];
  const byId = new Map<string, CallRecord>();
  // Em streaming: em grupo grande o arquivo passa do teto de string do Node (~2 GB).
  const linhas = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  for await (const line of linhas) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const c = JSON.parse(trimmed) as CallRecord;
      if (c.callId) byId.set(c.callId, c); // última linha vence (status evolui)
    } catch {
      // linha corrompida
    }
  }

  const out: MessageView[] = [];
  for (const c of byId.values()) {
    const num = numberFromJid(c.from);
    const name =
      (contacts.names.get(num) && contacts.names.get(num) !== num
        ? (contacts.names.get(num) as string)
        : null) ?? c.fromName;
    out.push({
      id: `call:${c.callId}`,
      timestamp: c.timestamp,
      group: '',
      groupJid: '',
      sender: c.from,
      senderName: name,
      fromMe: false,
      type: 'call',
      text: '',
      quotedText: null,
      quotedSender: null,
      mediaPath: null,
      transcript: null,
      reactions: [],
      receipt: null,
      poll: null,
      call: { outcome: c.outcome, isVideo: c.isVideo, isGroup: c.isGroup, fromName: name },
    });
  }
  return out;
}

/** Lê as mensagens de um grupo já com transcrição, reações, receipts e enquetes. */
/**
 * Registros crus do chat, direto do cache por mtime — sem sidecars, sem
 * transcrições, sem remontagem de view. É o leitor das visões agregadas
 * (inbox, clientes), que varrem TODOS os chats por request: o caminho
 * completo (readGroupMessages) abre um arquivo de transcrição por mídia e
 * não escala pra varredura.
 */
/**
 * Registros crus de uma conversa. Aceita a chave completa
 * (`<linha>--<slug>`) ou o slug legado da linha padrão — slug puro de outra
 * linha é ambíguo por definição; quem tem o resumo deve passar a chave
 * (`chaveDoGrupo`). Lê dentro do DATA_DIR da linha.
 */
export async function readGroupRecords(chaveOuSlug: string): Promise<MessageRecord[]> {
  const { linha, slug } = entradaDaConversa(chaveOuSlug, idDaLinhaPadrao(registroDeLinhas()));
  const records = await cachedByStat(safeDataPathLinha(linha, slug, 'messages.jsonl'), parseJsonl);
  if (!records) return [];
  const overlays = await readMediaOverlays([slug], linha);
  if (overlays.size === 0) return records;
  // O array vem do cache por mtime: nunca mutar os registros originais.
  return records.map((r) => {
    const overlay = overlays.get(r.id);
    if (overlay === undefined) return r;
    const { mediaPendente: _pendente, ...semPendente } = r;
    return { ...semPendente, mediaPath: overlay };
  });
}

/** Total de mensagens de um chat (parse cacheado por mtime — barato). */
export async function countGroupMessages(chaveOuSlug: string): Promise<number> {
  return (await readGroupRecords(chaveOuSlug)).length;
}

/**
 * Janela de mensagens (estilo WhatsApp): sem opts devolve TUDO (uso interno/
 * legado); com `limit` devolve as últimas N, e com `before` (id) as N
 * anteriores àquela mensagem — pra paginação ao rolar pra cima. A janela é
 * cortada ANTES do enriquecimento (transcrição abre um arquivo por mídia),
 * então limitar também corta o custo de I/O, não só o payload.
 */
export async function readGroupMessages(
  chaveOuSlug: string,
  opts: { limit?: number; before?: string; irmaos?: string[]; contatos?: Contacts } = {},
): Promise<MessageView[]> {
  const registro = registroDeLinhas();
  const { linha: linhaId, slug } = entradaDaConversa(chaveOuSlug, idDaLinhaPadrao(registro), registro);
  const linhaRec = linhaConhecida(linhaId, registro);
  const jsonlPath = safeDataPathLinha(linhaId, slug, 'messages.jsonl');
  const all = await cachedByStat(jsonlPath, parseJsonl);
  if (!all) return [];
  let records = all;
  let inicio = 0;
  let antesDe: string | undefined;
  if (opts.limit || opts.before) {
    let end = all.length;
    if (opts.before) {
      const idx = all.findIndex((r) => r.id === opts.before);
      if (idx < 0) return []; // âncora sumiu (rotação/merge) → fim da paginação
      end = idx;
      antesDe = all[idx]?.timestamp;
    }
    inicio = Math.max(0, end - (opts.limit ?? end));
    records = all.slice(inicio, end);
  }
  const sidecarSlugs = opts.irmaos?.length ? opts.irmaos : [slug];
  const [reactions, contacts] = await Promise.all([
    readReactions(sidecarSlugs, linhaId),
    opts.contatos ?? buildContacts(),
  ]);
  const [receipts, polls, edits, deletes, calls, mediaOverlays] = await Promise.all([
    readReceipts(sidecarSlugs, contacts, linhaId),
    readPolls(chaveOuSlug, contacts),
    readEdits(sidecarSlugs, linhaId),
    readDeletes(sidecarSlugs, linhaId),
    readCalls(chaveOuSlug, contacts),
    readMediaOverlays(sidecarSlugs, linhaId),
  ]);
  const views = await Promise.all(
    records.map(async (r) => {
      const deleted = deletes.has(r.id);
      const edit = edits.get(r.id);
      // Apagada: esconde conteúdo/mídia/transcrição, preserva autor+timestamp.
      // Editada: troca o texto pelo novo e marca o selo (não toca mídia).
      const text = deleted ? '' : (edit ? edit.newText : r.text);
      // Overlay é a resolução mais nova (vence mediaPath null e redelivery).
      const mediaPathBruto = mediaOverlays.get(r.id) ?? r.mediaPath ?? null;
      // Mídia resolvida pelo overlay (ou nunca pendente): o marcador sai da view;
      // apagada também não mostra marcador.
      const { mediaPendente, ...semPendente } = r;
      const midiaPendente = Boolean(mediaPendente) && !deleted && !mediaOverlays.has(r.id);
      return {
        ...semPendente,
        ...(midiaPendente ? { mediaPendente } : {}),
        text,
        // mediaPath devolvido à UI é relativo à raiz do painel: nas linhas
        // não-principais ganha o prefixo do dataDir dela (a mídia em disco
        // continua relativa à linha; a transcrição lê pelo caminho cru).
        mediaPath: deleted || !mediaPathBruto ? null : caminhoMediaNaLinha(linhaRec, mediaPathBruto),
        location: deleted ? undefined : r.location,
        vcard: deleted ? undefined : r.vcard,
        transcript: deleted ? null : await readTranscript(chaveOuSlug, mediaPathBruto),
        reactions: reactions.get(r.id) ?? [],
        receipt: r.fromMe ? (receipts.get(r.id) ?? null) : null,
        poll: r.type === 'poll' ? (polls.get(r.id) ?? null) : null,
        edited: Boolean(edit) && !deleted,
        deleted,
      } satisfies MessageView;
    }),
  );

  // Interleava as chamadas (itens de sistema) por timestamp com as mensagens —
  // restritas ao intervalo da janela, senão chamadas antigas vazam pra dentro dela.
  let windowCalls = calls;
  if ((opts.limit || opts.before) && calls.length > 0) {
    const first = inicio > 0 ? records[0]?.timestamp : undefined;
    windowCalls = calls.filter(
      (c) => (!first || c.timestamp >= first) && (!antesDe || c.timestamp < antesDe),
    );
  }
  if (windowCalls.length === 0) return views;
  return [...views, ...windowCalls].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}
