/*
 * Copyright 2026 Rodrigo Sumioshi
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import type {
  AnyMessageContent,
  BaileysEventMap,
  WACallEvent,
  WAMessage,
  WAMessageKey,
  WASocket,
} from 'baileys';
import makeWASocket, {
  DEFAULT_CONNECTION_CONFIG,
  DisconnectReason,
  decryptPollVote,
  fetchLatestWaWebVersion,
  getContentType,
  getKeyAuthor,
  jidNormalizedUser,
  normalizeMessageContent,
  type proto,
  useMultiFileAuthState,
  WAMessageStubType,
} from 'baileys';
import qrcode from 'qrcode-terminal';
import type {
  GatewayStatus,
  GroupInfo,
  InboundCall,
  InboundDelete,
  InboundEdit,
  InboundMessage,
  InboundPoll,
  InboundPollVote,
  InboundPresence,
  InboundReaction,
  InboundReceipt,
  MetaEnvio,
  OutboundMedia,
  ReceiptStatus,
} from '../core/message.js';
import type { WhatsAppGateway } from '../core/ports.js';
import { RecusaEnvio } from '../humano/fila-core.js';
import type { Passo } from '../humano/plano.js';
import { dormir as dormirAbortavel } from '../humano/tempo.js';
import { baileysLogger, logger } from '../logger.js';
import { writeJsonAtomicNode } from '../storage/atomic.js';
import { ChatStateStore } from '../storage/chatStateStore.js';
import { ContactStore } from '../storage/contactStore.js';
import { PollStore } from '../storage/pollStore.js';
import { archiveAuthDir } from './auth-reset.js';
import {
  editedTextFrom,
  isDirectJid,
  mapCall,
  mapMessage,
  mapPoll,
  mapPresence,
  mapReaction,
  mapStatusCode,
  resolveConversation,
  toMillis,
} from './mapper.js';
import { MIME_BY_EXT } from './mime.js';
import { lerOndas } from './ondas.js';

type ConnectionUpdate = BaileysEventMap['connection.update'];
type MessagesUpsert = BaileysEventMap['messages.upsert'];
type MessagesReaction = BaileysEventMap['messages.reaction'];
type MessagesUpdate = BaileysEventMap['messages.update'];
type MessageReceiptUpdate = BaileysEventMap['message-receipt.update'];
type HistorySet = BaileysEventMap['messaging-history.set'];
type PresenceUpdate = BaileysEventMap['presence.update'];
type ChatsUpsert = BaileysEventMap['chats.upsert'];
type ChatsUpdate = BaileysEventMap['chats.update'];

/** Estado agregado de entrega/leitura de uma mensagem própria em grupo. */
interface ReceiptState {
  groupJid: string;
  status: ReceiptStatus;
  /** userJids que já entregaram (delivered). */
  delivered: Set<string>;
  /** userJids que já leram. */
  read: Set<string>;
}

/** Ordem dos status para "o mais avançado vence". */
const STATUS_RANK: Record<ReceiptStatus, number> = {
  sent: 0,
  delivered: 1,
  read: 2,
};

/** Teto de receipts em memória (serviço 24/7) — evita crescimento ilimitado. */
const MAX_RECEIPTS = 1000;
/**
 * Teto de ids de mensagem lembrados para dedup (history sync vs upsert). O
 * history pode despejar meses de conversa; sem dedup, reprocessar duplicaria.
 */
const MAX_SEEN_IDS = 50_000;
/** Reenvio é pedido segundos ou minutos depois do envio: guardar o recente basta. */
const MAX_ENVIADAS_RECENTES = 1000;
/** Mensagens recebidas lembradas por chat (pra citar no envio). */
const MAX_RECEBIDAS_POR_CHAT = 400;
/** Reconexão: backoff exponencial com teto. */
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

/** Infere o mimetype de um documento pela extensão, usando o mapa compartilhado; sem correspondência, `application/octet-stream`. */
function inferDocumentMimetype(path: string): string {
  return MIME_BY_EXT[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

const pexec = promisify(execFile);

/**
 * Nota de voz no WhatsApp exige OGG/Opus de verdade — mandar outro codec (mp3,
 * m4a...) com o mimetype de opus forjado faz o app do destinatário falhar ao
 * decodificar (o erro genérico de download que ele mostra não tem nada a ver
 * com rede). Reencoda sempre, mesmo em arquivos que já dizem ser .ogg, pra não
 * confiar cegamente na extensão.
 */
async function toOggOpus(inputPath: string): Promise<string> {
  const outPath = join(tmpdir(), `wac-audio-${randomUUID()}.ogg`);
  await pexec('ffmpeg', ['-y', '-i', inputPath, '-c:a', 'libopus', '-b:a', '32k', '-vn', outPath]);
  return outPath;
}

/** Traduz uma OutboundMedia de domínio no content que o Baileys espera. */
function toMessageContent(media: OutboundMedia): AnyMessageContent {
  switch (media.kind) {
    case 'image':
      return { image: { url: media.path }, caption: media.caption };
    case 'document':
      return {
        document: { url: media.path },
        fileName: media.fileName,
        mimetype: media.mimetype ?? inferDocumentMimetype(media.path),
        caption: media.caption,
      };
    case 'audio':
      return {
        audio: { url: media.path },
        ptt: true,
        mimetype: 'audio/ogg; codecs=opus',
      };
    case 'video':
      return { video: { url: media.path }, caption: media.caption };
    case 'gif':
      return {
        video: { url: media.path },
        gifPlayback: true,
        caption: media.caption,
      };
  }
}

/**
 * Adapter do Baileys. É o ÚNICO arquivo que conhece a lib — conexão, QR,
 * reconexão, descoberta de grupos e tradução de eventos para o domínio.
 */
export class BaileysGateway implements WhatsAppGateway {
  private sock: WASocket | null = null;
  private readonly emitter = new EventEmitter();
  /** jid do grupo -> nome (subject). */
  private readonly groups = new Map<string, string>();
  /** targetId da minha mensagem -> estado agregado de entrega/leitura (LRU limitado). */
  private readonly receipts = new Map<string, ReceiptState>();
  /**
   * Ids de mensagem já emitidos (dedup entre `messages.upsert` e history sync).
   * O collector grava append-only sem dedup na escrita, então a barreira fica
   * aqui: id já visto = não re-emite. Map (não Set) para evict FIFO por teto.
   */
  private readonly seenIds = new Map<string, true>();
  private stopping = false;
  /** Tentativas de reconexão seguidas (reset ao abrir) — alimenta o backoff. */
  private reconnectAttempts = 0;
  /** Código de pareamento já pedido neste socket (o QR gira, o pedido não repete). */
  private pairCodeRequested = false;
  private lastQr: string | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  /** Serializa transições de socket (connect/reconnect/resetSession/repair) para evitar 2 sockets simultâneos. */
  private connQueue: Promise<unknown> = Promise.resolve();
  /** Mapa LID↔telefone↔nome persistido em `<DATA_DIR>/.contacts.json`. */
  private readonly contacts: ContactStore;
  /**
   * Registro server-side de enquetes (secret + opções) em `<DATA_DIR>/.polls.json`.
   * Guarda o `messageSecret` necessário pra decifrar votos; nunca exposto ao painel.
   */
  private readonly polls: PollStore;
  /**
   * Estado de chats (pinned/muted/archived/markedAsUnread) em `<DATA_DIR>/.chats.json`.
   * Reflete o que o operador marca no celular — SÓ LEITURA, nunca chamamos chatModify.
   */
  private readonly chatStates: ChatStateStore;
  /**
   * JIDs já inscritos em `presenceSubscribe` (só inscrevemos UMA vez por jid por
   * conexão — re-inscrever floda o servidor). Limpo a cada (re)conexão.
   */
  private readonly presenceSubscribed = new Set<string>();
  /** Key da última msg RECEBIDA por chat — usada pro "visto" da entrega humanizada. */
  private readonly lastIncomingKey = new Map<string, WAMessageKey>();
  /** Últimas mensagens RECEBIDAS por chat (WAMessage cru) — para citar (`quoted`) no envio. */
  private readonly recebidasRecentes = new Map<string, WAMessage[]>();
  /** Envios que saíram mas ficaram sem socket para ecoar — reconciliados ao reconectar. */
  private readonly enviosPendentes = new Map<
    string,
    { jid: string; sent: WAMessage; meta?: MetaEnvio }
  >();
  private readonly enviosPendentesPath: string;
  /** Conteúdo das últimas mensagens ENVIADAS, por id — responde o `getMessage` do Baileys. */
  private readonly enviadasRecentes = new Map<string, NonNullable<WAMessage['message']>>();
  /** Intervalo de renovação do "digitando…" (o WhatsApp expira o indicador em ~10 s). */
  private renovarComposingMs = 8000;
  /** Quanto uma entrega espera a reconexão trocar o socket antes de desistir do balão. */
  private esperaSocketMs = 15_000;
  /**
   * Resolve quando o 1º `refreshGroups()` (carregamento dos nomes de grupo)
   * completa. As mensagens só são processadas depois disso: na janela inicial do
   * boot o `groups` ainda está vazio e, como o slug da pasta deriva do NOME do
   * grupo, uma mensagem sem nome resolvido grava com o JID cru e FRAGMENTA o
   * histórico do grupo numa pasta separada (slug `<jid>-g-us`). Depois do 1º
   * carregamento o await é instantâneo.
   */
  private groupsReady: Promise<void>;
  private markGroupsReady: () => void = () => {};

  constructor(
    private readonly authDir: string,
    dataDir: string,
    private readonly pairNumber?: string,
  ) {
    this.contacts = new ContactStore(dataDir);
    this.polls = new PollStore(dataDir);
    this.chatStates = new ChatStateStore(dataDir);
    this.enviosPendentesPath = join(dataDir, '.envios-pendentes.json');
    this.groupsReady = new Promise<void>((resolve) => {
      this.markGroupsReady = resolve;
    });
  }

  onMessage(handler: (message: InboundMessage) => void): void {
    this.emitter.on('message', handler);
  }

  onGroups(handler: (groups: GroupInfo[]) => void): void {
    this.emitter.on('groups', handler);
  }

  onStatus(handler: (status: GatewayStatus) => void): void {
    this.emitter.on('status', handler);
  }

  onReaction(handler: (reaction: InboundReaction) => void): void {
    this.emitter.on('reaction', handler);
  }

  onReceipt(handler: (receipt: InboundReceipt) => void): void {
    this.emitter.on('receipt', handler);
  }

  onPresence(handler: (presence: InboundPresence) => void): void {
    this.emitter.on('presence', handler);
  }

  onPoll(handler: (poll: InboundPoll) => void): void {
    this.emitter.on('poll', handler);
  }

  onPollVote(handler: (vote: InboundPollVote) => void): void {
    this.emitter.on('pollVote', handler);
  }

  onCall(handler: (call: InboundCall) => void): void {
    this.emitter.on('call', handler);
  }

  onEdit(handler: (edit: InboundEdit) => void): void {
    this.emitter.on('edit', handler);
  }

  onDelete(handler: (del: InboundDelete) => void): void {
    this.emitter.on('delete', handler);
  }

  async getAvatarUrl(jid: string): Promise<string | null> {
    if (!this.sock) return null;
    try {
      return (await this.sock.profilePictureUrl(jid, 'image')) ?? null;
    } catch {
      // Grupo sem foto ou sem permissão → ignora silenciosamente.
      return null;
    }
  }

  async updateProfileName(nome: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.updateProfileName(nome);
  }

  async updateProfileStatus(recado: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.updateProfileStatus(recado);
  }

  async updateProfilePicture(path: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    // Baileys aceita `{ url }` (lê do disco) igual ao envio de mídia.
    await this.sock.updateProfilePicture(this.sock.user?.id ?? '', {
      url: path,
    });
  }

  async start(): Promise<void> {
    // Recupera o mapa de contatos já conhecido (sidecar de execuções anteriores).
    await this.contacts.load();
    // Recupera enquetes conhecidas (secret) — votos antigos ainda decifram.
    await this.polls.load();
    await this.carregarEnviosPendentes();
    await this.connect();
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.teardownSocket();
    await this.connQueue;
    await this.contacts.flush();
    await this.polls.flush();
    await this.chatStates.flush();
  }

  private serializarConexao<T>(fn: () => Promise<T>): Promise<T> {
    const passo = this.connQueue.then(fn);
    this.connQueue = passo.catch(() => undefined);
    return passo;
  }

  /** Remove todos os listeners do socket atual (inclusive creds.update), fecha e zera `this.sock`. */
  private teardownSocket(): void {
    const current = this.sock;
    this.sock = null;
    if (!current) return;
    try {
      current.ev.removeAllListeners('connection.update');
      current.ev.removeAllListeners('messages.upsert');
      current.ev.removeAllListeners('messages.reaction');
      current.ev.removeAllListeners('messages.update');
      current.ev.removeAllListeners('message-receipt.update');
      current.ev.removeAllListeners('contacts.upsert');
      current.ev.removeAllListeners('contacts.update');
      current.ev.removeAllListeners('lid-mapping.update');
      current.ev.removeAllListeners('messaging-history.set');
      current.ev.removeAllListeners('call');
      current.ev.removeAllListeners('groups.update');
      current.ev.removeAllListeners('group-participants.update');
      current.ev.removeAllListeners('chats.upsert');
      current.ev.removeAllListeners('chats.update');
      current.ev.removeAllListeners('chats.delete');
      current.ev.removeAllListeners('presence.update');
      current.ev.removeAllListeners('blocklist.set');
      current.ev.removeAllListeners('blocklist.update');
      current.ev.removeAllListeners('creds.update');
      current.end(undefined);
    } catch {
      // socket já morto — segue
    }
  }

  /** Força uma reconexão imediata mantendo as credenciais atuais. */
  async reconnect(): Promise<void> {
    if (this.stopping) return;
    await this.serializarConexao(async () => {
      if (this.stopping) return;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.reconnectAttempts = 0;
      logger.info('🔄 Reconexão manual solicitada pelo painel.');
      this.emitter.emit('status', {
        connection: 'connecting',
        qr: null,
        pairingCode: null,
      } satisfies GatewayStatus);
      await this.connectInner(true);
    });
  }

  /**
   * Encerra a sessão atual, arquiva as credenciais antigas e inicia novo
   * pareamento (QR code / código por número) sob demanda do painel.
   */
  async resetSession(): Promise<void> {
    if (this.stopping) return;
    await this.serializarConexao(async () => {
      if (this.stopping) return;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.reconnectAttempts = 0;
      this.lastQr = null;
      logger.warn('🔌 Troca de aparelho / novo QR solicitada pelo painel.');
      const current = this.sock;
      if (current) {
        try {
          current.ev.removeAllListeners('connection.update');
        } catch {
          // ignora
        }
        if (current.user) {
          await Promise.race([
            current.logout().catch(() => {}),
            new Promise<void>((r) => setTimeout(r, 2500)),
          ]);
        }
      }
      // Fecha socket e remove creds.update ANTES de arquivar authDir.
      this.teardownSocket();
      this.limparSessao();
      this.emitter.emit('status', {
        connection: 'connecting',
        qr: null,
        pairingCode: null,
      } satisfies GatewayStatus);
      const backup = await archiveAuthDir(this.authDir);
      if (backup) logger.warn({ backup }, '🗄️  Credenciais antigas arquivadas.');
      await this.connectInner(true);
    });
  }

  private limparSessao(): void {
    this.groups.clear();
    this.seenIds.clear();
    this.receipts.clear();
    this.lastIncomingKey.clear();
    this.recebidasRecentes.clear();
    this.enviadasRecentes.clear();
    this.groupsReady = new Promise<void>((resolve) => {
      this.markGroupsReady = resolve;
    });
  }

  /** Jid normalizado da PRÓPRIA conta (chat "você mesmo") — null sem sessão. */
  selfJid(): string | null {
    return this.sock?.user?.id ? jidNormalizedUser(this.sock.user.id) : null;
  }

  private resolveQuoted(jid: string, quotedId?: string): WAMessage | undefined {
    if (!quotedId) return undefined;
    const alvo = isDirectJid(jid) ? this.canonicalSlug(jid) : jid;
    for (const [chat, mensagens] of this.recebidasRecentes) {
      if ((isDirectJid(chat) ? this.canonicalSlug(chat) : chat) !== alvo) continue;
      const recente = mensagens.find((m) => m.key.id === quotedId);
      if (recente) return recente;
    }
    throw new RecusaEnvio('A mensagem a citar não está no histórico recente deste chat.');
  }

  async sendText(
    jid: string,
    text: string,
    mentions?: string[],
    meta?: MetaEnvio,
    quotedId?: string,
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const content = mentions?.length ? { text, mentions } : { text };
    const quoted = this.resolveQuoted(jid, quotedId);
    const sent = await this.sock.sendMessage(jid, content, quoted ? { quoted } : undefined);
    this.echoSent(jid, sent, meta);
  }

  async checkNumber(number: string): Promise<{ exists: boolean; jid: string | null }> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const [result] = (await this.sock.onWhatsApp(number)) ?? [];
    return result?.exists ? { exists: true, jid: result.jid } : { exists: false, jid: null };
  }

  async requestPairingCode(phoneNumber: string): Promise<string> {
    const digits = phoneNumber.replace(/\D/g, '');
    if (!digits) throw new Error('number é obrigatório (dígitos com DDI)');
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const code = await this.sock.requestPairingCode(digits);
    this.emitter.emit('status', {
      connection: undefined,
      qr: this.lastQr,
      pairingCode: code,
    } satisfies GatewayStatus);
    return code;
  }

  async sendMedia(
    jid: string,
    media: OutboundMedia,
    meta?: MetaEnvio,
    quotedId?: string,
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const quoted = this.resolveQuoted(jid, quotedId);
    const opts = quoted ? { quoted } : undefined;
    if (media.kind !== 'audio') {
      const sent = await this.sock.sendMessage(jid, toMessageContent(media), opts);
      this.echoSent(jid, sent, meta);
      return;
    }
    const oggPath = await toOggOpus(media.path);
    try {
      const ondas = await lerOndas(oggPath);
      const sent = await this.sock.sendMessage(
        jid,
        { ...toMessageContent({ ...media, path: oggPath }), ...ondas },
        opts,
      );
      this.echoSent(jid, sent, meta);
    } finally {
      await unlink(oggPath).catch(() => {});
    }
  }

  async deleteMessage(
    jid: string,
    key: { id: string; participant?: string; fromMe?: boolean },
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const targetKey: WAMessageKey = {
      remoteJid: jid,
      id: key.id,
      participant: key.participant,
      fromMe: key.fromMe ?? true,
    };
    await this.sock.sendMessage(jid, { delete: targetKey });
    this.handleRevoke(jid, key.id, { participant: key.participant });
  }

  async sendReaction(
    jid: string,
    key: { id: string; participant?: string; fromMe?: boolean },
    emoji: string,
  ): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const targetKey: WAMessageKey = {
      remoteJid: jid,
      id: key.id,
      participant: key.participant,
      fromMe: key.fromMe ?? false,
    };
    await this.sock.sendMessage(jid, {
      react: { text: emoji, key: targetKey },
    });
    this.echoReaction(jid, targetKey, emoji);
  }

  async editText(jid: string, msgId: string, texto: string): Promise<void> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    await this.sock.sendMessage(jid, {
      text: texto,
      edit: { remoteJid: jid, id: msgId, fromMe: true },
    });
  }

  private lembrarRecebida(jid: string, wa: WAMessage): void {
    const lista = this.recebidasRecentes.get(jid) ?? [];
    lista.push(wa);
    if (lista.length > MAX_RECEBIDAS_POR_CHAT)
      lista.splice(0, lista.length - MAX_RECEBIDAS_POR_CHAT);
    this.recebidasRecentes.set(jid, lista);
  }

  async marcarLido(jid: string): Promise<void> {
    const key = this.lastIncomingKey.get(jid);
    if (!key || !this.sock) return;
    try {
      await this.sock.readMessages([key]);
    } catch {
      /* visto é best-effort */
    }
  }

  async sendPresence(estado: 'available' | 'unavailable'): Promise<void> {
    if (!this.sock) return;
    try {
      await this.sock.sendPresenceUpdate(estado);
    } catch {
      /* presença é best-effort */
    }
  }

  async entregarHumano(
    jid: string,
    plano: Passo[],
    signal?: AbortSignal,
    aoEnviar?: (enviados: number) => void,
  ): Promise<{ enviados: number; total: number; cancelado: boolean }> {
    if (!this.sock) throw new Error('Coletor não está conectado ao WhatsApp.');
    const total = plano.filter((p) => p.tipo === 'enviar').length;
    let enviados = 0;
    let cancelado = false;
    const dormir = (ms: number) => dormirAbortavel(ms, signal);
    // Uma entrega dura minutos e a reconexão troca `this.sock` no meio: cada
    // passo resolve o socket na hora, nunca guarda o do início.
    const presenca = async (p: 'composing' | 'paused') => {
      try {
        await this.sock?.sendPresenceUpdate(p, jid);
      } catch {
        /* presença falhando não pode impedir o texto */
      }
    };

    try {
      for (const passo of plano) {
        // Checado entre passos e de novo logo antes de cada envio: cancelar é
        // sempre "não mandar o próximo", nunca cortar um sendMessage já disparado.
        if (signal?.aborted) {
          cancelado = true;
          break;
        }
        switch (passo.tipo) {
          case 'pausa':
            await presenca('paused');
            await dormir(passo.ms);
            break;
          case 'digitando': {
            // O indicador expira sozinho: renova enquanto o passo durar.
            let restante = passo.ms;
            while (restante > 0 && !signal?.aborted) {
              await presenca('composing');
              const fatia = Math.min(restante, this.renovarComposingMs);
              await dormir(fatia);
              restante -= fatia;
            }
            break;
          }
          case 'enviar': {
            if (signal?.aborted) {
              cancelado = true;
              break;
            }
            try {
              const quoted = this.resolveQuoted(jid, passo.citar);
              const sent = await this.enviarBalao(jid, passo.texto, quoted, signal, passo.mentions);
              if (!sent) {
                cancelado = true;
                break;
              }
              this.echoSent(jid, sent);
              enviados += 1;
              aoEnviar?.(enviados);
            } catch (e) {
              const msg = e instanceof Error ? e.message : String(e);
              throw new Error(
                `entrega humanizada interrompida no balão ${enviados + 1}/${total} (${enviados} enviado(s)): ${msg}`,
              );
            }
            break;
          }
        }
        if (cancelado) break;
      }
    } finally {
      await presenca('paused');
    }
    return { enviados, total, cancelado };
  }

  /**
   * Socket pronto pra enviar. Sem socket (ou com o que acabou de falhar,
   * `diferenteDe`), espera a reconexão trocar o objeto por até
   * `esperaSocketMs`. `null` = o sinal abortou enquanto esperava.
   */
  private async socketAtual(
    signal?: AbortSignal,
    diferenteDe?: WASocket | null,
  ): Promise<WASocket | null> {
    const limite = Date.now() + this.esperaSocketMs;
    for (;;) {
      if (signal?.aborted) return null;
      const s = this.sock;
      if (s && s !== diferenteDe) return s;
      const resta = limite - Date.now();
      if (resta <= 0) throw new Error('Coletor não está conectado ao WhatsApp.');
      await dormirAbortavel(Math.min(100, resta), signal);
    }
  }

  /**
   * Manda um balão pelo socket atual. "Connection Closed" o Baileys lança
   * ANTES de escrever no websocket, então nada saiu: espera o socket novo e
   * tenta uma segunda vez. Qualquer outro erro sobe. `null` = abortado sem enviar.
   */
  private async enviarBalao(
    jid: string,
    texto: string,
    quoted: WAMessage | undefined,
    signal?: AbortSignal,
    mentions?: string[],
  ): Promise<WAMessage | null> {
    const sock = await this.socketAtual(signal);
    if (!sock) return null;
    const content = mentions?.length ? { text: texto, mentions } : { text: texto };
    const opts = quoted ? { quoted } : undefined;
    try {
      return (await sock.sendMessage(jid, content, opts)) ?? null;
    } catch (e) {
      if (!(e instanceof Error && e.message === 'Connection Closed')) throw e;
      const novo = await this.socketAtual(signal, sock);
      if (!novo) return null;
      return (await novo.sendMessage(jid, content, opts)) ?? null;
    }
  }

  /**
   * O `messages.reaction` não reflete a reação que EU mesmo envio, então a
   * emitimos pelo fluxo normal (igual o echoSent) para cair no reactions.jsonl.
   */
  private echoReaction(jid: string, targetKey: WAMessageKey, emoji: string): void {
    const groupName = this.groups.get(jid) ?? jid;
    const mapped = mapReaction(
      {
        key: targetKey,
        reaction: {
          text: emoji,
          key: { remoteJid: jid, fromMe: true },
          senderTimestampMs: Date.now(),
        },
      },
      groupName,
    );
    if (mapped)
      this.emitter.emit('reaction', {
        ...mapped,
        conversationSlug: this.canonicalSlug(jid),
      });
  }

  /**
   * O Baileys ecoa a mensagem enviada como type 'append' (que ignoramos no
   * upsert). Então mapeamos e emitimos nós mesmos, pelo fluxo normal, para o
   * balão "Você" aparecer no painel.
   */
  /**
   * Conteúdo de uma mensagem enviada por este processo, pelo id. É o que o
   * Baileys pede (`getMessage`) quando o aparelho do destinatário solicita
   * reenvio — comum no primeiro contato, em que a sessão de criptografia ainda
   * não existia. Sem isso a mensagem fica em "aguardando mensagem".
   */
  mensagemEnviada(key: { id?: string | null }): NonNullable<WAMessage['message']> | undefined {
    return key.id ? this.enviadasRecentes.get(key.id) : undefined;
  }

  private lembrarEnviada(sent: WAMessage | undefined): void {
    const id = sent?.key?.id;
    if (!id || !sent?.message) return;
    this.enviadasRecentes.set(id, sent.message);
    if (this.enviadasRecentes.size > MAX_ENVIADAS_RECENTES) {
      const maisAntiga = this.enviadasRecentes.keys().next().value;
      if (maisAntiga !== undefined) this.enviadasRecentes.delete(maisAntiga);
    }
  }

  private echoSent(jid: string, sent: WAMessage | undefined, meta?: MetaEnvio): void {
    this.lembrarEnviada(sent);
    if (!sent) return;
    if (!this.sock) {
      // A mensagem já saiu no WhatsApp; sem socket não há eco. Persiste e
      // reconcilia quando a conexão abrir, para não sumir do painel/jsonl.
      this.persistirEnvioPendente(jid, sent, meta);
      return;
    }
    this.emitirEco(jid, sent, meta);
  }

  private async persistirEnvioPendente(
    jid: string,
    sent: WAMessage,
    meta?: MetaEnvio,
  ): Promise<void> {
    const id = sent.key?.id;
    if (id) this.enviosPendentes.set(id, { jid, sent, meta });
    try {
      await this.gravarEnviosPendentes();
    } catch (err) {
      logger.warn({ err }, 'Falha ao persistir envio pendente de eco.');
    }
  }

  private async gravarEnviosPendentes(): Promise<void> {
    await writeJsonAtomicNode(this.enviosPendentesPath, [...this.enviosPendentes.values()]);
  }

  private async carregarEnviosPendentes(): Promise<void> {
    try {
      const raw = await readFile(this.enviosPendentesPath, 'utf8');
      const lista = JSON.parse(raw) as Array<{ jid: string; sent: WAMessage; meta?: MetaEnvio }>;
      if (!Array.isArray(lista)) return;
      for (const item of lista) {
        if (item?.sent?.key?.id && item.jid) this.enviosPendentes.set(item.sent.key.id, item);
      }
    } catch {
      // sem arquivo ou corrompido — nada a reconciliar
    }
  }

  /** Reconcilia envios sem eco assim que o socket fica disponível. */
  private async reconciliarEnviosPendentes(): Promise<void> {
    if (!this.sock || this.enviosPendentes.size === 0) return;
    const pendentes = [...this.enviosPendentes.values()];
    this.enviosPendentes.clear();
    for (const { jid, sent, meta } of pendentes) {
      const sock = this.sock;
      if (!sock) {
        if (sent.key?.id) this.enviosPendentes.set(sent.key.id, { jid, sent, meta });
        continue;
      }
      try {
        this.emitirEco(jid, sent, meta);
      } catch (err) {
        logger.warn({ err, id: sent.key?.id }, 'Falha ao reconciliar eco pendente.');
      }
    }
    try {
      await this.gravarEnviosPendentes();
    } catch (err) {
      logger.warn({ err }, 'Falha ao regravar envios pendentes.');
    }
  }

  private emitirEco(jid: string, sent: WAMessage, meta?: MetaEnvio): void {
    if (!this.sock) {
      this.persistirEnvioPendente(jid, sent, meta);
      return;
    }
    const groupName = this.groups.get(jid) ?? jid;
    const mapped = mapMessage(sent, this.sock, groupName);
    // Só aqui se sabe que o envio foi deste processo — marca antes do dedup/emissão.
    if (mapped)
      this.emitMessageDeduped({
        ...mapped,
        conversationSlug: this.canonicalSlug(jid),
        origem: 'coletor',
        ...(meta ?? {}),
      });
  }

  /**
   * Emite uma mensagem normalizada uma única vez por `id`. Barreira de dedup
   * compartilhada por upsert/history/echo — o collector grava append-only sem
   * dedup na escrita, então não re-emitir é o que evita linhas duplicadas.
   */
  private emitMessageDeduped(msg: InboundMessage): void {
    const chave = `${msg.groupJid}\u0000${msg.id}`;
    if (this.seenIds.has(chave)) return;
    this.seenIds.set(chave, true);
    if (this.seenIds.size > MAX_SEEN_IDS) {
      const oldest = this.seenIds.keys().next().value;
      if (oldest !== undefined) this.seenIds.delete(oldest);
    }
    this.emitter.emit('message', msg);
  }

  private async connect(propagarErro = false): Promise<void> {
    await this.serializarConexao(() => this.connectInner(propagarErro));
  }

  private async connectInner(propagarErro: boolean): Promise<void> {
    if (this.stopping) return;
    try {
      // Desliga o socket anterior (evita listeners/conexões órfãos a cada reconexão).
      this.teardownSocket();
      // Nova conexão = novas subscriptions de presença (o servidor não lembra as antigas).
      this.presenceSubscribed.clear();
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      if (this.stopping) return;
      let version = DEFAULT_CONNECTION_CONFIG.version;
      try {
        const atual = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(5_000) });
        if (atual.isLatest) version = atual.version;
      } catch (err) {
        logger.warn({ err }, 'Falha ao buscar versão do WhatsApp Web; usando padrão embutido.');
      }
      if (this.stopping) return;
      const sock = makeWASocket({
        version,
        auth: state,
        logger: baileysLogger,
        markOnlineOnConnect: false,
        syncFullHistory: true,
        emitOwnEvents: false,
        // Reenvio pedido pelo destinatário: o Baileys recriptografa o original.
        getMessage: async (key) => this.mensagemEnviada(key),
      });
      this.sock = sock;

      // Pareamento headless por código: o pedido é feito no primeiro QR que chega
      // (ver onConnectionUpdate). Novo socket = pedido liberado de novo.
      this.pairCodeRequested = false;

      sock.ev.on('creds.update', saveCreds);
      sock.ev.on('connection.update', (update) => this.onConnectionUpdate(update));
      sock.ev.on('messages.upsert', (upsert) => {
        void this.onMessagesUpsert(upsert).catch((err) =>
          logger.error({ err }, 'Falha ao processar messages.upsert.'),
        );
      });
      sock.ev.on('messages.reaction', (reactions) => this.onMessagesReaction(reactions));
      sock.ev.on('messages.update', (updates) => this.onMessagesUpdate(updates));
      sock.ev.on('message-receipt.update', (updates) => this.onMessageReceiptUpdate(updates));

      // --- Captura de contatos (mapa LID↔telefone↔nome) ---
      sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) this.contacts.mergeContact(c);
      });
      sock.ev.on('contacts.update', (updates) => {
        for (const c of updates) this.contacts.mergeContact(c);
      });
      // Vínculo direto LID↔telefone publicado pela lib.
      sock.ev.on('lid-mapping.update', (m) => {
        if (m?.lid && m?.pn) this.contacts.mergeLidPn(m.lid, m.pn);
      });
      // History sync também traz contatos e mapeamentos LID/PN — e o acervo de
      // mensagens, que agora indexamos pelo mesmo caminho do upsert (dedup por id).
      sock.ev.on(
        'messaging-history.set',
        ({ contacts, lidPnMappings, messages, progress, isLatest, syncType }) => {
          for (const c of contacts ?? []) this.contacts.mergeContact(c);
          for (const m of lidPnMappings ?? []) {
            if (m?.lid && m?.pn) this.contacts.mergeLidPn(m.lid, m.pn);
          }
          logger.info(
            {
              count: messages?.length ?? 0,
              progress: progress ?? null,
              isLatest: isLatest ?? null,
              syncType: syncType ?? null,
            },
            '📜 History sync recebido.',
          );
          void this.onHistorySet(messages).catch((err) =>
            logger.error({ err }, 'Falha ao processar history sync.'),
          );
        },
      );

      // --- Listeners de fundação (ondas seguintes) — por ora só logam/persistem o mínimo ---
      sock.ev.on('call', (calls) => this.onCallEvent(calls));
      sock.ev.on('groups.update', (updates) => {
        for (const g of updates) logger.debug({ id: g.id, subject: g.subject }, '👥 groups.update');
      });
      sock.ev.on('group-participants.update', (ev) => {
        logger.debug(
          { id: ev.id, action: ev.action, count: ev.participants?.length ?? 0 },
          '👥 group-participants.update',
        );
      });
      sock.ev.on('chats.upsert', (chats) => this.onChatsUpsert(chats));
      sock.ev.on('chats.update', (updates) => this.onChatsUpdate(updates));
      sock.ev.on('chats.delete', (ids) => {
        logger.debug({ count: ids.length }, '💬 chats.delete');
        for (const id of ids) {
          // Tenta resolver o slug como grupo (subject) ou DM — usa o nome do grupo
          // se conhecido; senão deriva o slug do jid diretamente.
          const slug = this.groups.has(id)
            ? this.slugFromJid(id)
            : isDirectJid(id)
              ? this.canonicalSlug(id)
              : this.slugFromJid(id);
          this.chatStates.delete(slug);
        }
      });
      sock.ev.on('presence.update', (p) => this.onPresenceUpdate(p));
      sock.ev.on('blocklist.set', (b) =>
        logger.debug({ count: b.blocklist?.length ?? 0 }, '🚫 blocklist.set'),
      );
      sock.ev.on('blocklist.update', (b) =>
        logger.debug({ type: b.type, count: b.blocklist?.length ?? 0 }, '🚫 blocklist.update'),
      );
    } catch (err) {
      logger.error({ err }, 'Falha ao conectar ao WhatsApp. Reagendando com backoff...');
      if (!this.stopping) this.scheduleReconnect();
      if (propagarErro) throw err;
    }
  }

  /**
   * Deriva o conversationSlug de um JID de grupo usando o nome conhecido (subject).
   * Para grupos sem nome em memória, slug do próprio jid como fallback.
   */
  private canonicalSlug(jid: string, alt?: string | null): string {
    if (jid.endsWith('@lid')) {
      const phone = alt?.endsWith('@s.whatsapp.net')
        ? alt.split('@')[0]?.split(':')[0]
        : this.contacts.phoneOf((jid.split('@')[0] ?? '').split(':')[0] ?? '');
      if (phone) return `dm-${phone}`;
    }
    return resolveConversation(jid, this.groups.get(jid) ?? jid, null).conversationSlug;
  }

  private slugFromJid(jid: string): string {
    const name = this.groups.get(jid);
    if (name) {
      const { conversationSlug } = resolveConversation(jid, name, null);
      return conversationSlug;
    }
    // Fallback — usa jid cru (raro: grupo sem subject ainda carregado).
    const { conversationSlug } = resolveConversation(jid, jid, null);
    return conversationSlug;
  }

  /**
   * Extrai as flags de estado de um objeto de chat do Baileys e grava no sidecar.
   * Só LEITURA — nunca chama chatModify nem altera nada no WhatsApp.
   *
   * Campos relevantes (proto.IConversation, herdado por Chat):
   *   pinned: number|null  — timestamp de pino (truthy = fixado)
   *   archived: boolean|null
   *   muteEndTime: number|Long|null  — epoch em segundos (0 ou no passado = não silenciado)
   *   markedAsUnread: boolean|null
   */
  private applyChatState(
    jid: string,
    chat: {
      pinned?: number | null;
      archived?: boolean | null;
      muteEndTime?: number | { toNumber(): number } | null;
      markedAsUnread?: boolean | null;
      conversationTimestamp?: number | { toNumber(): number } | null;
    },
  ): void {
    if (!jid) return;

    const slug = isDirectJid(jid) ? this.canonicalSlug(jid) : this.slugFromJid(jid);

    const nowSec = Math.floor(Date.now() / 1000);
    const pinnedTs = typeof chat.pinned === 'number' ? chat.pinned : null;
    const muteRaw = chat.muteEndTime;
    const muteEndSec =
      muteRaw == null ? 0 : typeof muteRaw === 'number' ? muteRaw : muteRaw.toNumber();

    const convRaw = chat.conversationTimestamp;
    const lastActivity =
      convRaw == null ? undefined : typeof convRaw === 'number' ? convRaw : convRaw.toNumber();

    this.chatStates.upsert(slug, {
      pinned: Boolean(pinnedTs),
      pinnedAt: pinnedTs ?? null,
      muted: muteEndSec > nowSec,
      archived: Boolean(chat.archived),
      markedAsUnread: Boolean(chat.markedAsUnread),
      // Só grava quando o evento trouxe o timestamp (senão preserva o anterior).
      ...(lastActivity !== undefined ? { lastActivity } : {}),
    });
  }

  /**
   * `chats.upsert` — lista inicial de conversas entregue no boot (sync).
   * Cada item é um Chat completo; capturamos as flags de estado.
   */
  private onChatsUpsert(chats: ChatsUpsert): void {
    logger.debug({ count: chats.length }, '💬 chats.upsert');
    for (const chat of chats) {
      if (!chat.id) continue;
      this.applyChatState(chat.id, chat);
    }
    void this.chatStates.flush();
  }

  /**
   * `chats.update` — delta de propriedades alteradas (pin/unpin, mute, archive...).
   * O objeto pode trazer só os campos que mudaram (Partial<Chat>), então fazemos
   * merge com o estado anterior via `upsert` (que preserva campos não presentes).
   */
  private onChatsUpdate(updates: ChatsUpdate): void {
    logger.debug({ count: updates.length }, '💬 chats.update');
    for (const update of updates) {
      if (!update.id) continue;
      // Só aplica os campos que vieram no update (os outros mantêm o valor anterior).
      const partial: {
        pinned?: number | null;
        archived?: boolean | null;
        muteEndTime?: number | { toNumber(): number } | null;
        markedAsUnread?: boolean | null;
      } = {};
      if ('pinned' in update) partial.pinned = update.pinned ?? null;
      if ('archived' in update) partial.archived = update.archived ?? null;
      if ('muteEndTime' in update) partial.muteEndTime = update.muteEndTime as number | null;
      if ('markedAsUnread' in update) partial.markedAsUnread = update.markedAsUnread ?? null;
      const comTimestamp = 'conversationTimestamp' in update;

      // Se nenhum campo de estado chegou, ignora (pode ser timestamp/lastMsg only).
      const hasState =
        'pinned' in update ||
        'archived' in update ||
        'muteEndTime' in update ||
        'markedAsUnread' in update;
      if (!hasState && !comTimestamp) continue;

      this.applyChatState(update.id, {
        ...partial,
        ...(comTimestamp ? { conversationTimestamp: update.conversationTimestamp } : {}),
      });
    }
  }

  /**
   * Eventos de chamada (`call`). Só LEITURA: normaliza pelo mapper e emite ao
   * domínio (o collector grava no calls.jsonl, dedup por callId na leitura). O
   * status evolui ao longo da chamada (offer→ringing→accept/reject/timeout/
   * terminate) — emitimos cada transição; o leitor aplica "último vence".
   * Mesma regra de filtro do resto do pipeline (grupos @g.us + DMs).
   */
  private onCallEvent(calls: WACallEvent[]): void {
    for (const c of calls) {
      const mapped = mapCall(c);
      if (!mapped) continue;
      if (!(mapped.chatJid.endsWith('@g.us') || isDirectJid(mapped.chatJid))) continue;
      // Em grupo, o nome legível é o subject conhecido; sobrescreve o fallback.
      this.emitter.emit('call', {
        ...mapped,
        conversationSlug: this.canonicalSlug(mapped.chatJid),
      } satisfies InboundCall);
    }
  }

  /**
   * `presence.update` (digitando/gravando/online/visto por último). Só LEITURA:
   * normaliza pelo mapper e emite ao domínio (o collector grava no sidecar
   * volátil). Filtra grupos/DMs como o resto do pipeline; não loga em flood.
   */
  private onPresenceUpdate(p: PresenceUpdate): void {
    const jid = p.id;
    if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) return;
    const mapped = mapPresence(jid, this.groups.get(jid) ?? jid, p.presences);
    if (mapped)
      this.emitter.emit('presence', {
        ...mapped,
        conversationSlug: this.canonicalSlug(jid),
      });
  }

  /**
   * Inscreve-se para RECEBER a presença de um jid (`presenceSubscribe`). Discreto
   * e idempotente: só inscreve uma vez por jid por conexão. Best-effort — falha
   * (jid inválido/sem permissão) é engolida. Não envia/altera nada na conta.
   */
  private subscribePresence(jid: string): void {
    const sock = this.sock;
    if (!sock) return;
    if (!(jid.endsWith('@g.us') || isDirectJid(jid))) return;
    if (this.presenceSubscribed.has(jid)) return;
    this.presenceSubscribed.add(jid);
    sock.presenceSubscribe(jid).catch(() => {
      // Sem permissão / jid inválido — desmarca para tentar de novo numa próxima.
      this.presenceSubscribed.delete(jid);
    });
  }

  /**
   * `messages.update` traz o `status` numérico agregado (sobretudo em 1:1, mas
   * também dá o pulso geral em grupo). Usamos para o status "macro" da mensagem.
   */
  private onMessagesUpdate(updates: MessagesUpdate): void {
    for (const { key, update } of updates) {
      const jid = key.remoteJid;
      const id = key.id;
      // Grupo (@g.us) e DM 1:1 — o grosso do atendimento é DM, não pode se perder.
      if (!jid || !id || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;

      // Revogação ("apagada para todos"): o Baileys decodifica o protocolMessage
      // REVOKE e re-emite aqui com messageStubType = REVOKE e message = null. O
      // key.id já é o da mensagem ORIGINAL (a lib troca). Aplica-se a qualquer
      // autor (não só fromMe), então tratamos ANTES do gate de receipt.
      if (update.messageStubType === WAMessageStubType.REVOKE) {
        this.handleRevoke(jid, id, key);
        continue;
      }

      // Edição: o Baileys re-emite com update.message = { editedMessage: {...} }.
      // key.id é o da original. Vale para qualquer autor.
      if (update.message) {
        const content = update.message as proto.IMessage;
        if (content.editedMessage || content.protocolMessage?.editedMessage) {
          this.handleEdit(jid, id, content);
          continue;
        }
      }

      if (!key.fromMe) continue; // a partir daqui, só receipts de mensagens que EU enviei
      const status = mapStatusCode(update.status);
      if (!status) continue;
      this.bumpReceiptStatus(jid, id, status);
      this.emitReceipt(jid, id);
    }
  }

  /**
   * Emite a revogação de uma mensagem (id = mensagem original). O collector
   * grava no deletes.jsonl; a leitura esconde o conteúdo e marca "apagada".
   */
  private handleRevoke(jid: string, targetId: string, key: { participant?: string | null }): void {
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('delete', {
      targetId,
      chatJid: jid,
      isDirect: conv.isDirect,
      conversationSlug: this.canonicalSlug(jid),
      by: key.participant || (isDirectJid(jid) ? jid : null),
      timestamp: new Date(),
    } satisfies InboundDelete);
  }

  /**
   * Emite a edição de uma mensagem (id = mensagem original) com o texto novo. Se
   * a edição não trouxer texto interpretável (só mídia trocada), ignora.
   */
  private handleEdit(jid: string, targetId: string, content: proto.IMessage): void {
    const newText = editedTextFrom(content);
    if (newText === null) return;
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('edit', {
      targetId,
      chatJid: jid,
      isDirect: conv.isDirect,
      conversationSlug: this.canonicalSlug(jid),
      newText,
      timestamp: new Date(),
    } satisfies InboundEdit);
  }

  /**
   * `message-receipt.update` traz o receipt POR participante. É a única fonte
   * de "lida por N" em grupo: `readTimestamp` = leu, `receiptTimestamp` = recebeu.
   */
  private onMessageReceiptUpdate(updates: MessageReceiptUpdate): void {
    for (const { key, receipt } of updates) {
      if (!key.fromMe) continue;
      const jid = key.remoteJid;
      const id = key.id;
      // Grupo (@g.us) e DM 1:1. Em DM o leitor é o próprio contato do DM, então
      // `userJid` pode vir vazio — caímos no `remoteJid` como leitor único.
      if (!jid || !id || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      const state = this.ensureReceiptState(jid, id);
      const user = receipt.userJid ?? (isDirectJid(jid) ? jid : undefined);
      if (!user) continue;
      if (toMillis(receipt.readTimestamp) > 0 || toMillis(receipt.playedTimestamp) > 0) {
        state.read.add(user);
        state.delivered.add(user);
        this.bumpReceiptStatus(jid, id, 'read');
      } else if (toMillis(receipt.receiptTimestamp) > 0) {
        state.delivered.add(user);
        this.bumpReceiptStatus(jid, id, 'delivered');
      }
      this.emitReceipt(jid, id);
    }
  }

  private ensureReceiptState(jid: string, id: string): ReceiptState {
    let state = this.receipts.get(id);
    if (!state) {
      state = {
        groupJid: jid,
        status: 'sent',
        delivered: new Set(),
        read: new Set(),
      };
      this.receipts.set(id, state);
      // Evict do mais antigo quando passa do teto (Map preserva ordem de inserção).
      if (this.receipts.size > MAX_RECEIPTS) {
        const oldest = this.receipts.keys().next().value;
        if (oldest !== undefined) this.receipts.delete(oldest);
      }
    }
    return state;
  }

  private bumpReceiptStatus(jid: string, id: string, status: ReceiptStatus): void {
    const state = this.ensureReceiptState(jid, id);
    if (STATUS_RANK[status] > STATUS_RANK[state.status]) state.status = status;
  }

  private emitReceipt(jid: string, id: string): void {
    const state = this.receipts.get(id);
    if (!state) return;
    // Em DM o slug é `dm-<handle>` (não `slugify(jid)`); resolveConversation
    // unifica grupo e DM. groupName de DM cai no handle quando não há pushName.
    const conv = resolveConversation(jid, this.groups.get(jid) ?? jid, null);
    this.emitter.emit('receipt', {
      groupJid: jid,
      groupName: conv.groupName,
      isDirect: conv.isDirect,
      conversationSlug: this.canonicalSlug(jid),
      targetId: id,
      status: state.status,
      readBy: state.read.size,
      deliveredBy: state.delivered.size,
      readByJids: [...state.read],
      deliveredByJids: [...state.delivered],
      timestamp: new Date(),
    } satisfies InboundReceipt);
  }

  private onMessagesReaction(reactions: MessagesReaction): void {
    for (const item of reactions) {
      const jid = item.key.remoteJid;
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue; // grupos e DMs
      const groupName = this.groups.get(jid) ?? jid;
      const mapped = mapReaction(item, groupName);
      if (mapped)
        this.emitter.emit('reaction', {
          ...mapped,
          conversationSlug: this.canonicalSlug(jid),
        });
    }
  }

  private onConnectionUpdate(update: ConnectionUpdate): void {
    const { connection, lastDisconnect, qr, receivedPendingNotifications } = update;
    if (qr) {
      logger.info('📲 Escaneie o QR code abaixo (WhatsApp › Aparelhos conectados):');
      qrcode.generate(qr, { small: true });
      this.requestPairCodeOnce();
    }
    if (connection === 'open') {
      logger.info('✅ Conectado ao WhatsApp.');
      this.reconnectAttempts = 0; // conexão estável → zera o backoff
      void this.refreshGroups();
      void this.reconciliarEnviosPendentes();
    }
    // `logged_out` distingue, para o painel e para vigias externos, a sessão
    // invalidada (exige re-pareamento) da queda transitória que reconecta só.
    let effective: string | undefined = connection;
    let disconnectReason: string | null | undefined;
    if (connection === 'close') {
      const boom = lastDisconnect?.error as
        | { output?: { statusCode?: number }; message?: string }
        | undefined;
      const code = boom?.output?.statusCode;
      if (this.onClose(lastDisconnect)) {
        effective = 'logged_out';
      } else {
        disconnectReason = code
          ? `status ${code}${boom?.message ? `: ${boom.message}` : ''}`
          : (boom?.message ?? 'desconectado');
      }
    }
    if (connection === 'open' || effective === 'logged_out') {
      this.lastQr = null;
    } else if (qr) {
      this.lastQr = qr;
    }
    // Publica o estado para o painel (QR, conexão e saúde de sincronização).
    if (effective || qr || typeof receivedPendingNotifications === 'boolean') {
      this.emitter.emit('status', {
        connection: effective,
        qr: qr ?? null,
        ...(connection === 'open' || effective === 'logged_out' ? { pairingCode: null } : {}),
        ...(typeof receivedPendingNotifications === 'boolean'
          ? { pendingSyncDone: receivedPendingNotifications }
          : connection === 'open'
            ? { pendingSyncDone: false }
            : {}),
        ...(disconnectReason ? { disconnectReason } : {}),
      } satisfies GatewayStatus);
    }
  }

  /**
   * Pareamento headless por código (servidor sem tela, ex.: nuvem). Só dispara
   * quando o servidor emitiu um QR — ou seja, quando NÃO há sessão autenticada.
   * Pedir o código por cima de uma sessão já pareada (pelo QR do painel, ou na
   * reconexão logo após o pareamento) faz o servidor invalidá-la: o histórico
   * chega a carregar e em seguida a sessão cai com loggedOut. Um flag de
   * `creds.registered` não serve de guarda aqui — ele não reflete o pareamento
   * por QR. Sem PAIR_NUMBER, o fluxo é só QR.
   */
  private requestPairCodeOnce(): void {
    if (!this.pairNumber || this.pairCodeRequested || !this.sock) return;
    this.pairCodeRequested = true;
    this.sock
      .requestPairingCode(this.pairNumber)
      .then((code) => {
        this.emitter.emit('status', {
          connection: undefined,
          qr: this.lastQr,
          pairingCode: code,
        } satisfies GatewayStatus);
        logger.info(
          { code },
          '🔗 Código de pareamento — WhatsApp › Aparelhos conectados › Conectar com número de telefone',
        );
      })
      .catch((err) => logger.error({ err }, 'Falha ao gerar código de pareamento (use o QR).'));
  }

  /** Agenda reconexão com backoff exponencial + jitter. */
  private scheduleReconnect(statusCode?: number): void {
    if (this.stopping) return;
    const base = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** this.reconnectAttempts);
    const delayMs = Math.floor(base / 2 + (base / 2) * Math.random());
    this.reconnectAttempts += 1;
    logger.warn(
      { statusCode, delayMs, attempt: this.reconnectAttempts },
      '🔁 Conexão caiu. Reconectando com backoff...',
    );
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delayMs);
  }

  /** Trata a queda de conexão. Retorna true quando a sessão foi invalidada. */
  private onClose(lastDisconnect: ConnectionUpdate['lastDisconnect']): boolean {
    if (this.stopping) return false;
    const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
      ?.statusCode;
    if (statusCode === DisconnectReason.loggedOut) {
      logger.error(
        '⚠️  Sessão invalidada pelo servidor. Arquivando credenciais e voltando ao modo de pareamento (QR no painel /config).',
      );
      void this.repair();
      return true;
    }
    this.scheduleReconnect(statusCode);
    return false;
  }

  /**
   * Sessão invalidada: arquiva as credenciais mortas e reconecta sem elas —
   * o Baileys entra em modo de pareamento e o QR novo chega ao painel.
   * Reconectar com as credenciais antigas seria inútil (o servidor as rejeita).
   */
  private async repair(): Promise<void> {
    await this.serializarConexao(async () => {
      if (this.stopping) return;
      try {
        this.teardownSocket();
        this.limparSessao();
        const backup = await archiveAuthDir(this.authDir);
        if (backup) logger.warn({ backup }, '🗄️  Credenciais antigas arquivadas.');
        await this.connectInner(false);
      } catch (err) {
        logger.error({ err }, 'Falha ao voltar ao modo de pareamento após logout.');
      }
    });
  }

  private async onMessagesUpsert(upsert: MessagesUpsert): Promise<void> {
    // Observabilidade do backfill: loga a chegada CRUA da notificação de
    // history sync (a resposta do celular ao fetchMessageHistory), antes de
    // qualquer filtro — separa "celular não respondeu" de "resposta descartada".
    for (const wa of upsert.messages) {
      const hs = wa.message?.protocolMessage?.historySyncNotification;
      if (hs) {
        logger.info(
          { syncType: hs.syncType ?? null, upsertType: upsert.type },
          '📥 historySyncNotification recebida.',
        );
      }
    }
    if (upsert.type !== 'notify' && upsert.type !== 'append') return;
    // Espera os nomes de grupo carregarem: sem isso o slug sairia do JID cru e
    // fragmentaria o histórico do grupo (ver groupsReady). Instantâneo após o 1º.
    await this.groupsReady;
    const sock = this.sock;
    if (!sock) return;
    const LIMIAR_HISTORICO_MS = 5 * 60_000;
    for (const wa of upsert.messages) {
      const jid = wa.key.remoteJid;
      const rawTs = Number(wa.messageTimestamp ?? 0);
      const tsMs = rawTs > 0 ? (rawTs > 1e12 ? rawTs : rawTs * 1000) : Date.now();
      const ehHistorico = upsert.type === 'append' && Date.now() - tsMs > LIMIAR_HISTORICO_MS;
      if (!wa.key.fromMe && jid && !ehHistorico) {
        this.lastIncomingKey.set(jid, wa.key);
        this.lembrarRecebida(jid, wa);
      }
      // Coleta grupos (@g.us) e DMs (contato 1:1); ignora broadcast/status e afins.
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      // Chat ativo (chegou mensagem recente) → passa a receber presença dele.
      if (!ehHistorico) this.subscribePresence(jid);
      this.captureSenderFromMessage(wa);
      const groupName = this.groups.get(jid) ?? jid;
      // Enquete: registra (secret + opções) e emite a definição p/ apuração.
      this.handlePoll(wa, groupName);
      // Voto de enquete: decifra e emite (o pollUpdateMessage não vira balão).
      if (this.handlePollVote(wa, groupName)) continue;
      const mapped = mapMessage(wa, sock, groupName);
      if (mapped) {
        this.emitMessageDeduped({
          ...mapped,
          conversationSlug: this.canonicalSlug(jid, wa.key.remoteJidAlt),
          ...(ehHistorico ? { historico: true } : {}),
        });
      }
    }
  }

  /**
   * History sync (`messaging-history.set`) despeja meses de conversa no primeiro
   * pareamento. Indexamos essas mensagens pelo mesmo caminho do upsert: mesma
   * regra de filtro (grupos @g.us + DMs), normalização via mapper e dedup por id
   * (não duplica o que já veio em tempo real nem o que já está no jsonl). O
   * download de mídia é best-effort — o mapper já monta o descritor e o collector
   * decide; se a mídia de history não baixar, o registro vai sem arquivo.
   */
  private async onHistorySet(messages: HistorySet['messages']): Promise<void> {
    if (!messages?.length) return;
    // Mesmo motivo do tempo real: sem os nomes carregados o slug sai do JID cru.
    await this.groupsReady;
    const sock = this.sock;
    if (!sock) return;
    for (const wa of messages) {
      const jid = wa.key?.remoteJid;
      if (!jid || !(jid.endsWith('@g.us') || isDirectJid(jid))) continue;
      this.captureSenderFromMessage(wa);
      const groupName = this.groups.get(jid) ?? jid;
      // Mesma regra do tempo real: registra enquetes e apura votos do acervo.
      this.handlePoll(wa, groupName);
      if (this.handlePollVote(wa, groupName)) continue;
      const mapped = mapMessage(wa, sock, groupName);
      if (mapped)
        this.emitMessageDeduped({
          ...mapped,
          historico: true,
          conversationSlug: this.canonicalSlug(jid, wa.key.remoteJidAlt),
        });
    }
  }

  /**
   * Detecta uma criação de enquete (`pollCreationMessage*`): registra o secret +
   * opções no PollStore (server-side, p/ decifrar votos depois) e emite a
   * definição normalizada pro collector persistir o polls.jsonl (sem secret).
   * Idempotente — re-registrar a mesma enquete não causa dano.
   */
  private handlePoll(wa: WAMessage, groupName: string): void {
    const result = mapPoll(wa, groupName);
    if (!result) return;
    const { poll, secretB64, creatorJid } = result;
    const options: Record<string, string> = {};
    for (const o of poll.options) options[o.hash] = o.name;
    this.polls.set(poll.pollMsgId, { creatorJid, secretB64, options });
    this.emitter.emit('poll', {
      ...poll,
      conversationSlug: this.canonicalSlug(wa.key.remoteJid ?? '', wa.key.remoteJidAlt),
    });
  }

  /**
   * Detecta um voto (`pollUpdateMessage`): busca o secret da enquete no
   * PollStore, decifra o voto com `decryptPollVote` e emite as opções (por
   * hash). O Baileys 7.x NÃO decifra votos sozinho (o caminho automático está
   * comentado na lib), então fazemos manualmente aqui. Retorna true se a
   * mensagem ERA um voto (não deve virar balão). Re-voto reescreve o anterior.
   */
  private handlePollVote(wa: WAMessage, groupName: string): boolean {
    const content = normalizeMessageContent(wa.message);
    if (!content || getContentType(content) !== 'pollUpdateMessage') return false;
    const update = content.pollUpdateMessage;
    const creationKey = update?.pollCreationMessageKey;
    const pollMsgId = creationKey?.id;
    const vote = update?.vote;
    if (!pollMsgId || !vote || !wa.key.remoteJid) return true; // era voto, mas incompleto

    const entry = this.polls.get(pollMsgId);
    if (!entry) {
      // Enquete desconhecida (criada antes do coletor existir / secret perdido).
      logger.warn({ pollMsgId }, '🗳️  Voto de enquete sem secret conhecido — ignorado.');
      return true;
    }

    const meId = this.sock?.user?.id ? jidNormalizedUser(this.sock.user.id) : undefined;
    const voterJid = getKeyAuthor(wa.key, meId);
    const pollCreatorJid = getKeyAuthor(creationKey, meId);
    try {
      const decrypted = decryptPollVote(vote, {
        pollEncKey: Buffer.from(entry.secretB64, 'base64'),
        pollCreatorJid,
        pollMsgId,
        voterJid,
      });
      const selectedHashes = (decrypted.selectedOptions ?? []).map((opt) =>
        Buffer.from(opt).toString(),
      );
      const conv = resolveConversation(wa.key.remoteJid, groupName, wa.pushName);
      const mapped: InboundPollVote = {
        pollMsgId,
        groupJid: wa.key.remoteJid,
        isDirect: conv.isDirect,
        conversationSlug: this.canonicalSlug(wa.key.remoteJid, wa.key.remoteJidAlt),
        voter: voterJid,
        voterName: wa.pushName?.trim() || voterJid.split('@')[0] || 'desconhecido',
        selectedHashes,
        timestamp: new Date(toMillis(wa.messageTimestamp) * 1000),
      };
      this.emitter.emit('pollVote', mapped);
    } catch (err) {
      logger.warn({ err, pollMsgId }, '🗳️  Falha ao decifrar voto de enquete.');
    }
    return true;
  }

  /**
   * Toda mensagem de grupo carrega o LID (`key.participant`) e o telefone real
   * (`key.participantAlt`) do remetente — a fonte mais rica de mapeamento em
   * tempo real. Em DM, `remoteJid`/`remoteJidAlt` cumprem o mesmo papel. O
   * `pushName` dá o nome. Sem isso, quem só posta (e some) ficaria sem telefone.
   */
  private captureSenderFromMessage(wa: WAMessage): void {
    const key = wa.key;
    if (key.fromMe && !(isDirectJid(key.remoteJid ?? '') && key.remoteJidAlt)) return;
    const name = key.fromMe ? undefined : wa.pushName?.trim() || undefined;
    // Em grupo: participant(+Alt). Em DM: remoteJid(+Alt).
    const primary = key.fromMe
      ? key.remoteJid
      : key.participant || (isDirectJid(key.remoteJid ?? '') ? key.remoteJid : null);
    const alt = key.fromMe
      ? key.remoteJidAlt
      : key.participant
        ? key.participantAlt
        : key.remoteJidAlt;
    const lid = pickByKind(primary, alt, 'lid');
    const phone = pickByKind(primary, alt, 'phone');
    if (lid || phone) this.contacts.merge({ lid, phone, name });
  }

  /** Telefone real de um user-part (LID→fone) via sidecar de contatos. */
  phoneOfContact(userPart: string): string | null {
    return this.contacts.phoneOf(userPart);
  }

  /** Última atividade conhecida (unix s) de um chat, pelo sidecar de estado. */
  lastActivityOf(slug: string): number | null {
    return this.chatStates.get(slug)?.lastActivity ?? null;
  }

  /**
   * Pede ao celular o histórico ANTERIOR à âncora (on-demand history sync).
   * A resposta chega assíncrona via messaging-history.set (dedup por id já
   * protege contra duplicata). Retorna false sem socket vivo.
   */
  async fetchHistoryBefore(
    jid: string,
    ancora: {
      id: string;
      timestampMs: number;
      fromMe: boolean;
      sender: string;
    },
    count = 50,
  ): Promise<boolean> {
    const sock = this.sock;
    if (!sock) return false;
    const key: WAMessageKey = {
      remoteJid: jid,
      id: ancora.id,
      fromMe: ancora.fromMe,
    };
    if (jid.endsWith('@g.us') && !ancora.fromMe && ancora.sender.includes('@')) {
      key.participant = ancora.sender;
    }
    // O campo do protocolo é oldestMsgTimestampMs — MILISSEGUNDOS. Em segundos
    // o celular procura a âncora em ~1970 e ignora o pedido em silêncio.
    await sock.fetchMessageHistory(
      Number.isFinite(count) ? Math.max(1, Math.min(100, Math.trunc(count))) : 50,
      key,
      ancora.timestampMs,
    );
    return true;
  }

  async refreshGroups(): Promise<void> {
    const sock = this.sock;
    if (!sock) {
      this.markGroupsReady();
      return;
    }
    try {
      const all = await sock.groupFetchAllParticipating();
      this.groups.clear();
      for (const meta of Object.values(all)) {
        this.groups.set(meta.id, meta.subject || meta.id);
        // Participantes trazem id/lid/phoneNumber/notify — alimenta o mapa.
        for (const p of meta.participants ?? []) this.contacts.mergeContact(p);
      }
      logger.info({ count: this.groups.size }, '👥 Grupos carregados.');
      const list: GroupInfo[] = [...this.groups.entries()].map(([id, name]) => ({ id, name }));
      this.emitter.emit('groups', list);
      // Tenta resolver telefones que faltam (LID -> PN) pela base de mapeamento.
      void this.resolveMissingPhones();
    } catch (err) {
      logger.error({ err }, 'Falha ao buscar a lista de grupos.');
    }
    // Libera o processamento de mensagens mesmo se o fetch falhar (idempotente):
    // segurar pra sempre travaria a coleta. Sem nome, cai pro fallback de antes.
    this.markGroupsReady();
    void this.contacts.flush();
  }

  /**
   * Para os contatos que só conhecemos por LID, tenta descobrir o telefone real
   * via `signalRepository.lidMapping.getPNForLID`. É best-effort: a lib pode não
   * ter o vínculo, e nesse caso o contato fica marcado sem telefone no painel.
   */
  private async resolveMissingPhones(): Promise<void> {
    const sock = this.sock;
    if (!sock) return;
    const store = sock.signalRepository?.lidMapping;
    if (!store) return;
    for (const lid of this.contacts.lidsWithoutPhone()) {
      try {
        const pn = await store.getPNForLID(`${lid}@lid`);
        if (pn) this.contacts.mergeLidPn(`${lid}@lid`, pn);
      } catch {
        // vínculo indisponível — segue (contato fica sem telefone resolvido)
      }
    }
    void this.contacts.flush();
  }
}

/**
 * Classifica um par de JIDs (primary/alt) e devolve a user-part do tipo pedido.
 * Em grupo LID, `participant` é `@lid` e `participantAlt` é `@s.whatsapp.net`
 * (ou vice-versa) — então olhamos os dois e escolhemos pelo sufixo.
 */
function pickByKind(
  a: string | null | undefined,
  b: string | null | undefined,
  kind: 'lid' | 'phone',
): string | undefined {
  const want = kind === 'lid' ? '@lid' : '@s.whatsapp.net';
  for (const jid of [a, b]) {
    if (jid?.endsWith(want)) return (jid.split('@')[0] ?? '').split(':')[0] || undefined;
  }
  return undefined;
}
