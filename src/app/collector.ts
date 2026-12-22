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

import { Readable } from 'node:stream';
import type { GroupConfig } from '../config/groups.js';
import type {
  CallRecord,
  DeleteRecord,
  EditRecord,
  InboundCall,
  InboundDelete,
  InboundEdit,
  InboundMessage,
  InboundPoll,
  InboundPollVote,
  InboundPresence,
  InboundReaction,
  InboundReceipt,
  MediaPendente,
  MessageRecord,
  PollRecord,
  PollVoteRecord,
  ReactionRecord,
  ReceiptRecord,
} from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import { logger } from '../logger.js';
import type { AncorasGruposStore } from '../storage/ancorasGruposStore.js';
import { mediaFileName, slugForGroup } from '../storage/paths.js';
import type { PresenceStore } from '../storage/presenceStore.js';
import { dispararWebPushCollector } from './web-push.js';
import { dispararWebhookCollector } from './webhooks.js';

/** Ajustes de mídia (timeout/fila de retry). Expostos para testes. */
export interface CollectorMediaOptions {
  /** Teto do download de mídia/avatar (ms). Padrão 60 s / 30 s. */
  midiaTimeoutMs?: number;
  avatarTimeoutMs?: number;
  /** Intervalo entre tentativas da mídia pendente (ms). */
  midiaRetryMs?: number;
  /** Tentativas totais antes de gravar o registro sem mídia. */
  midiaMaxTentativas?: number;
}

/** Estado de uma mídia aguardando reenvio (download pendurado/falho). */
interface MidiaPendente {
  msg: InboundMessage;
  slug: string;
  fileName: string;
  tentativas: number;
  timer: ReturnType<typeof setTimeout>;
}

/** Abrevia o await para o sinal abortar (timeout do download). */
function abortarAoSinal(signal: AbortSignal): Promise<never> {
  return new Promise((_, rej) => {
    if (signal.aborted) rej(new Error('timeout de mídia'));
    else signal.addEventListener('abort', () => rej(new Error('timeout de mídia')), { once: true });
  });
}

async function lerStream(stream: Readable, signal: AbortSignal): Promise<Buffer> {
  const parte = (err: unknown) => {
    stream.destroy(err instanceof Error ? err : new Error(String(err)));
  };
  signal.addEventListener('abort', () => parte(new Error('timeout de mídia')), { once: true });
  const chunks: Buffer[] = [];
  try {
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      if (signal.aborted) throw new Error('timeout de mídia');
    }
  } finally {
    stream.destroy();
  }
  return Buffer.concat(chunks);
}

/** Hooks opcionais: âncoras de grupo (mesmo sem watch) e aviso pós-gravação. */
export interface CollectorHooks {
  ancoras?: AncorasGruposStore;
  /** Disparado só depois de gravar no jsonl (grupo monitorado). */
  onGrupoGravado?: (groupJid: string) => void;
}

/**
 * Orquestra o fluxo de uma mensagem: filtra grupos monitorados, baixa a mídia
 * (com dedup) e grava o registro. Depende só das portas — nunca do Baileys.
 */
export class Collector {
  private hooks: CollectorHooks = {};
  private readonly midiasPendentes = new Map<string, MidiaPendente>();

  constructor(
    private readonly store: MessageStore,
    private readonly groups: GroupConfig,
    private readonly presence: PresenceStore,
    private readonly dataDir?: string,
    private readonly mediaOpts: CollectorMediaOptions = {},
  ) {}

  /** Liga sidecars/callbacks depois do composition root (evita ciclo de ctor). */
  setHooks(hooks: CollectorHooks): void {
    this.hooks = hooks;
  }

  async handle(msg: InboundMessage): Promise<void> {
    // Âncora de TODO grupo (monitorado ou não): só id/hora/remetente — nunca conteúdo.
    if (!msg.isDirect) {
      this.hooks.ancoras?.registrar(msg.groupJid, {
        id: msg.id,
        timestampMs: msg.timestamp.getTime(),
        fromMe: msg.fromMe,
        sender: msg.sender,
      });
    }

    // DMs são sempre coletados; grupos só quando marcados (opt-in).
    if (!msg.isDirect && !this.groups.isWatched(msg.groupJid)) return;

    const slug = msg.conversationSlug;
    if (!msg.media) {
      await this.gravarRegistro(msg, slug, null);
      return;
    }
    const fileName = mediaFileName(
      msg.timestamp,
      msg.senderName,
      msg.type,
      msg.id,
      msg.media.fileExtension,
    );
    const media = msg.media;
    const midia = await this.baixarESalvarMidia(msg, slug, fileName);
    if (midia.ok) {
      await this.gravarRegistro(msg, slug, midia.path);
      return;
    }
    // Falha/timeout: grava o registro JÁ (mediaPath null + marcador durável)
    // para a mensagem/legenda não sumirem se o coletor reiniciar; o retry
    // anexa o mediaPath no sidecar media.jsonl (overlay na leitura).
    // Limitação conhecida no boot: sem o download() do Baileys ao vivo não há
    // como rebaixar a mídia — o registro aparece com midia_pendente=true.
    await this.gravarRegistro(msg, slug, null, {
      kind: media.kind,
      mimetype: media.mimetype,
      fileExtension: media.fileExtension,
      fileName,
      tentativas: 0,
    });
    this.enfileirarMidiaPendente(msg, slug, fileName);
  }

  /** Grava o registro da mensagem (com `mediaPath`) e dispara side effects. */
  private async gravarRegistro(
    msg: InboundMessage,
    slug: string,
    mediaPath: string | null,
    mediaPendente?: MediaPendente,
  ): Promise<void> {
    const record: MessageRecord = {
      id: msg.id,
      timestamp: msg.timestamp.toISOString(),
      group: msg.groupName,
      groupJid: msg.groupJid,
      sender: msg.sender,
      senderName: msg.senderName,
      fromMe: msg.fromMe,
      type: msg.type,
      text: msg.text,
      ...(msg.quotedId ? { quotedId: msg.quotedId } : {}),
      quotedText: msg.quotedText,
      quotedSender: msg.quotedSender,
      ...(msg.location ? { location: msg.location } : {}),
      ...(msg.vcard ? { vcard: msg.vcard } : {}),
      ...(msg.contactName ? { contactName: msg.contactName } : {}),
      mediaPath,
      ...(mediaPendente ? { mediaPendente } : {}),
      ...(msg.duracao_s ? { duracao_s: msg.duracao_s } : {}),
      ...(msg.paginas ? { paginas: msg.paginas } : {}),
      ...(msg.origem ? { origem: msg.origem } : {}),
      ...(msg.ator ? { ator: msg.ator } : {}),
      ...(msg.usuario ? { usuario: msg.usuario } : {}),
    };

    try {
      const gravado = await this.store.saveRecord(slug, record);
      if (!gravado) {
        // Redelivery/registro já existente (ex.: pendente anterior): o registro
        // não é duplicado, mas a mídia baixada agora não pode ficar órfã.
        if (mediaPath) {
          try {
            await this.store.saveMediaPath(slug, { targetId: msg.id, mediaPath });
          } catch (err) {
            logger.error(
              { err, group: msg.groupName, id: msg.id },
              'Falha ao gravar overlay de mídia.',
            );
          }
        }
        return;
      }
      if (!msg.isDirect) this.hooks.onGrupoGravado?.(msg.groupJid);
      if (this.dataDir && !msg.historico) {
        void dispararWebhookCollector(
          this.dataDir,
          record.fromMe ? 'message.sent' : 'message.received',
          {
            slug,
            id: record.id,
            group: record.group,
            groupJid: record.groupJid,
            sender: record.sender,
            senderName: record.senderName,
            fromMe: record.fromMe,
            type: record.type,
            text: record.text,
            timestamp: record.timestamp,
          },
        ).catch(() => {});
        if (!record.fromMe) {
          void dispararWebPushCollector(this.dataDir, {
            slug,
            titulo: msg.isDirect
              ? record.senderName || record.group
              : `${record.group} · ${record.senderName || 'Contato'}`,
            texto: record.text || (record.type !== 'text' ? `[${record.type}]` : 'Nova mensagem'),
          }).catch(() => {});
        }
      }
    } catch (err) {
      logger.error({ err, group: msg.groupName, id: msg.id }, 'Falha ao gravar registro.');
    }
  }

  /** Grava uma reação (emoji) de um grupo monitorado ou de um DM. */
  async handleReaction(reaction: InboundReaction): Promise<void> {
    if (!reaction.isDirect && !this.groups.isWatched(reaction.groupJid)) return;
    const slug = reaction.conversationSlug;
    const record: ReactionRecord = {
      targetId: reaction.targetId,
      emoji: reaction.emoji,
      reactor: reaction.reactor,
      reactorName: reaction.reactorName,
      fromMe: reaction.fromMe,
      timestamp: reaction.timestamp.toISOString(),
    };
    try {
      await this.store.saveReaction(slug, record);
    } catch (err) {
      logger.error({ err, group: reaction.groupName }, 'Falha ao gravar reação.');
    }
  }

  /** Persiste a definição de uma enquete (sem secret) p/ o painel apurar votos. */
  async handlePoll(poll: InboundPoll): Promise<void> {
    if (!poll.isDirect && !this.groups.isWatched(poll.groupJid)) return;
    const record: PollRecord = {
      pollMsgId: poll.pollMsgId,
      question: poll.question,
      options: poll.options,
      selectableCount: poll.selectableCount,
      timestamp: poll.timestamp.toISOString(),
    };
    try {
      await this.store.savePoll(poll.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: poll.pollMsgId }, 'Falha ao gravar enquete.');
    }
  }

  /** Persiste um voto de enquete (append-only; apuração idempotente no leitor). */
  async handlePollVote(vote: InboundPollVote): Promise<void> {
    if (!vote.isDirect && !this.groups.isWatched(vote.groupJid)) return;
    const record: PollVoteRecord = {
      pollMsgId: vote.pollMsgId,
      voter: vote.voter,
      voterName: vote.voterName,
      selectedHashes: vote.selectedHashes,
      timestamp: vote.timestamp.toISOString(),
    };
    try {
      await this.store.savePollVote(vote.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: vote.pollMsgId }, 'Falha ao gravar voto de enquete.');
    }
  }

  /** Grava um receipt (entrega/leitura) de uma mensagem própria em grupo monitorado ou DM. */
  async handleReceipt(receipt: InboundReceipt): Promise<void> {
    // DMs são sempre coletados; grupos só quando marcados (opt-in) — espelha handle().
    if (!receipt.isDirect && !this.groups.isWatched(receipt.groupJid)) return;
    const slug = receipt.conversationSlug;
    const record: ReceiptRecord = {
      targetId: receipt.targetId,
      status: receipt.status,
      readBy: receipt.readBy,
      deliveredBy: receipt.deliveredBy,
      readByJids: receipt.readByJids,
      deliveredByJids: receipt.deliveredByJids,
      timestamp: receipt.timestamp.toISOString(),
    };
    try {
      await this.store.saveReceipt(slug, record);
    } catch (err) {
      logger.error({ err, group: receipt.groupName }, 'Falha ao gravar receipt.');
    }
  }

  /**
   * Grava uma chamada (calls.jsonl, append-only). O status evolui (offer→...→
   * accept/reject/timeout); cada transição é uma linha, e o leitor aplica
   * "último vence" por callId. Mesmo opt-in (DM sempre; grupo só monitorado).
   */
  async handleCall(call: InboundCall): Promise<void> {
    if (!call.isDirect && !this.groups.isWatched(call.chatJid)) return;
    const record: CallRecord = {
      callId: call.callId,
      from: call.from,
      fromName: call.fromName,
      isVideo: call.isVideo,
      isGroup: call.isGroup,
      status: call.status,
      outcome: call.outcome,
      timestamp: call.timestamp.toISOString(),
    };
    try {
      await this.store.saveCall(call.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: call.callId }, 'Falha ao gravar chamada.');
    }
  }

  /**
   * Grava uma edição de mensagem recebida (edits.jsonl, append-only). O
   * messages.jsonl é append-only — a edição vive aqui e é aplicada na leitura.
   */
  async handleEdit(edit: InboundEdit): Promise<void> {
    if (!edit.isDirect && !this.groups.isWatched(edit.chatJid)) return;
    const record: EditRecord = {
      targetId: edit.targetId,
      newText: edit.newText,
      timestamp: edit.timestamp.toISOString(),
    };
    try {
      await this.store.saveEdit(edit.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: edit.targetId }, 'Falha ao gravar edição.');
    }
  }

  /**
   * Grava a revogação de uma mensagem ("apagada para todos") no deletes.jsonl
   * (append-only). A leitura esconde o conteúdo original e marca "apagada".
   */
  async handleDelete(del: InboundDelete): Promise<void> {
    if (!del.isDirect && !this.groups.isWatched(del.chatJid)) return;
    const record: DeleteRecord = {
      targetId: del.targetId,
      by: del.by,
      timestamp: del.timestamp.toISOString(),
    };
    try {
      await this.store.saveDelete(del.conversationSlug, record);
    } catch (err) {
      logger.error({ err, id: del.targetId }, 'Falha ao gravar remoção.');
    }
  }

  /**
   * Atualiza a presença ATUAL (digitando/online/visto por último) de uma conversa
   * no sidecar volátil. Presença é efêmera: sobrescreve, não acumula histórico.
   * Mesmo opt-in das outras leituras (DM sempre; grupo só quando monitorado).
   */
  handlePresence(presence: InboundPresence): void {
    if (!presence.isDirect && !this.groups.isWatched(presence.chatJid)) return;
    this.presence.set({
      conversationSlug: presence.conversationSlug,
      chatJid: presence.chatJid,
      participant: presence.participant,
      state: presence.state,
      lastSeen: presence.lastSeen,
      timestamp: presence.timestamp.getTime(),
    });
  }

  /**
   * Baixa a foto de um grupo monitorado a partir da URL e salva como avatar.jpg
   * (cache sobrescrito). `url` null/erro = grupo sem foto → não faz nada.
   */
  async saveAvatar(groupJid: string, groupName: string, url: string | null): Promise<void> {
    if (!url || !this.groups.isWatched(groupJid)) return;
    const slug = slugForGroup(groupJid, groupName);
    try {
      const res = await fetch(url, {
        signal: AbortSignal.timeout(this.mediaOpts.avatarTimeoutMs ?? 30_000),
      });
      if (!res.ok || !res.body) return;
      const stream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
      await this.store.saveAvatar(slug, stream);
      logger.info({ group: groupName }, '🖼️  Foto do grupo atualizada.');
    } catch (err) {
      logger.warn({ err, group: groupName }, 'Falha ao baixar foto do grupo.');
    }
  }

  /**
   * Foto de perfil de CONTATO (DM): salva direto pelo slug — DMs não passam
   * pelo groups.config, então não há guard de watch aqui.
   */
  async saveAvatarDm(slug: string, url: string | null): Promise<boolean> {
    if (!url) return false;
    try {
      // Teto de 30 s: download pendurado prendia o ciclo do reconciliador.
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok || !res.body) return false;
      const stream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
      await this.store.saveAvatar(slug, stream);
      return true;
    } catch (err) {
      logger.warn({ err, slug }, 'Falha ao baixar foto do contato.');
      return false;
    }
  }

  /** Baixa a mídia para memória FORA do lock do arquivo e só então grava. */
  private async baixarESalvarMidia(
    msg: InboundMessage,
    slug: string,
    fileName: string,
  ): Promise<{ ok: true; path: string } | { ok: false }> {
    const media = msg.media;
    if (!media) return { ok: true, path: '' };
    try {
      if (await this.store.hasMedia(slug, media.kind, fileName)) {
        return { ok: true, path: `${slug}/${media.kind}/${fileName}` };
      }
      const ms = this.mediaOpts.midiaTimeoutMs ?? 60_000;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), ms);
      timer.unref?.();
      let buffer: Buffer;
      try {
        const stream = await Promise.race([media.download(), abortarAoSinal(ac.signal)]);
        buffer = await Promise.race([lerStream(stream, ac.signal), abortarAoSinal(ac.signal)]);
      } finally {
        clearTimeout(timer);
      }
      // Escrita no store (sob lock) usa só o buffer já baixado — sem I/O de rede.
      const path = await this.store.saveMedia(slug, media.kind, fileName, Readable.from(buffer));
      logger.info({ group: msg.groupName, file: fileName }, '⬇️  Mídia salva.');
      return { ok: true, path };
    } catch (err) {
      logger.warn(
        { err, group: msg.groupName, id: msg.id },
        'Falha ao baixar mídia; reenviando depois.',
      );
      return { ok: false };
    }
  }

  private chaveMidia(slug: string, msg: InboundMessage): string {
    return `${slug}\u0000${msg.id}`;
  }

  private enfileirarMidiaPendente(msg: InboundMessage, slug: string, fileName: string): void {
    const chave = this.chaveMidia(slug, msg);
    const existente = this.midiasPendentes.get(chave);
    if (existente) clearTimeout(existente.timer);
    const tentativas = existente ? existente.tentativas + 1 : 1;
    const max = this.mediaOpts.midiaMaxTentativas ?? 5;
    if (tentativas > max) {
      this.midiasPendentes.delete(chave);
      logger.error({ group: msg.groupName, id: msg.id }, 'Mídia pendente esgotou tentativas.');
      // O registro já existe com mediaPendente; fica midia_pendente=true.
      return;
    }
    const retryMs = this.mediaOpts.midiaRetryMs ?? 30_000;
    const timer = setTimeout(() => {
      void this.retentarMidia(chave);
    }, retryMs);
    timer.unref?.();
    this.midiasPendentes.set(chave, { msg, slug, fileName, tentativas, timer });
  }

  /** Tenta de novo uma mídia pendente; sucesso grava o registro com o caminho. */
  async retentarMidia(chave: string): Promise<void> {
    const pendente = this.midiasPendentes.get(chave);
    if (!pendente) return;
    this.midiasPendentes.delete(chave);
    const midia = await this.baixarESalvarMidia(pendente.msg, pendente.slug, pendente.fileName);
    if (midia.ok) {
      try {
        await this.store.saveMediaPath(pendente.slug, {
          targetId: pendente.msg.id,
          mediaPath: midia.path,
        });
      } catch (err) {
        logger.error(
          { err, group: pendente.msg.groupName, id: pendente.msg.id },
          'Falha ao gravar overlay de mídia.',
        );
      }
      return;
    }
    this.midiasPendentes.set(chave, pendente);
    this.enfileirarMidiaPendente(pendente.msg, pendente.slug, pendente.fileName);
  }
}
