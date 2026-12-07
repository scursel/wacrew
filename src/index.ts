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

import { watch } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { AntiFlood } from './app/anti-flood.js';
import { BackfillGrupos } from './app/backfill-grupos.js';
import { gruposLigadosAgora } from './app/backfill-grupos-core.js';
import { Collector } from './app/collector.js';
import { CoordenadorHistorico } from './app/coordenador-historico.js';
import { Despacho } from './app/despacho.js';
import { githubIssues } from './app/github-issues.js';
import { Radar } from './app/radar.js';
import { Reconciler } from './app/reconciler.js';
import { buscarUpstream, versaoBaileysInstalada } from './app/upstream-fetch.js';
import { obterChavesVapid } from './app/web-push.js';
import { env } from './config/env.js';
import { GroupConfig } from './config/groups.js';
import { startControlServer } from './control/server.js';
import type { GroupInfo } from './core/message.js';
import { FilaEnvio } from './humano/fila.js';
import { logger } from './logger.js';
import { AncorasGruposStore } from './storage/ancorasGruposStore.js';
import { FileStore } from './storage/fileStore.js';
import { setGroupSlugOverrides } from './storage/paths.js';
import { PresenceStore } from './storage/presenceStore.js';
import { StatusStore } from './storage/statusStore.js';
import { BaileysGateway } from './whatsapp/gateway.js';

async function main(): Promise<void> {
  // --- Composition root: instancia adapters concretos e injeta nas dependências ---
  // Garante as pastas-raiz antes de qualquer store escrever. Num volume novo (1º
  // deploy na nuvem) DATA_DIR/AUTH_DIR ainda não existem, e os sidecars de raiz
  // (.collector-status.json etc.) gravam direto em DATA_DIR sem criar a pasta —
  // sem isto o boot quebra em loop com ENOENT.
  await mkdir(env.DATA_DIR, { recursive: true });
  await mkdir(env.AUTH_DIR, { recursive: true });

  const groupConfig = new GroupConfig(env.GROUPS_CONFIG);
  await groupConfig.load();
  setGroupSlugOverrides(groupConfig.slugMap());

  const store = new FileStore(env.DATA_DIR);
  const status = new StatusStore(env.DATA_DIR);
  const presence = new PresenceStore(env.DATA_DIR);
  const ancorasGrupos = new AncorasGruposStore(env.DATA_DIR);
  await ancorasGrupos.load();
  const collector = new Collector(store, groupConfig, presence, env.DATA_DIR);
  const gateway = new BaileysGateway(env.AUTH_DIR, env.DATA_DIR, env.PAIR_NUMBER);

  // Publica o estado de conexão (QR/open/close) para o painel ler.
  let conectado = false;
  gateway.onStatus((s) => {
    if (s.connection === 'open') conectado = true;
    else if (s.connection) conectado = false;
    void status.setConnection(s.connection, s.qr, s.pairingCode, {
      pendingSyncDone: s.pendingSyncDone,
      disconnectReason: s.disconnectReason,
    });
  });

  const antiFlood = new AntiFlood({
    dataDir: env.DATA_DIR,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => gateway.sendText(jid, text),
  });

  // Fila de entregas humanizadas: tickets com latência humana, retomados no boot.
  const fila = await FilaEnvio.carregar({
    dataDir: env.DATA_DIR,
    gateway,
    conectado: () => conectado,
    antesDeEntregar: (ticket) => antiFlood.revalidarTicket(ticket),
  });
  fila.on('entrega', (t) => {
    if (t.estado === 'interrompido') {
      logger.warn(
        { ticket: t.id, jid: t.jid, motivo: t.motivo, enviados: t.enviados, total: t.total },
        '🛑 Entrega interrompida.',
      );
    }
  });

  // Garante chaves VAPID persistentes para Web Push (env ou .vapid-keys.json).
  void obterChavesVapid(env.DATA_DIR).catch((err) => {
    logger.warn({ err }, 'Falha ao inicializar chaves VAPID para Web Push.');
  });

  // Backfill sob demanda: ao ligar watch, pede histórico recente ao celular.
  const coordenadorHistorico = new CoordenadorHistorico();
  const backfillGrupos = new BackfillGrupos({
    coordenadorHistorico,
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    slugOf: (jid) => groupConfig.slugOf(jid),
    fetchHistoryBefore: (jid, ancora, count) => gateway.fetchHistoryBefore(jid, ancora, count),
    ancoras: ancorasGrupos,
  });
  await backfillGrupos.start();
  collector.setHooks({
    ancoras: ancorasGrupos,
    onGrupoGravado: (jid) => backfillGrupos.onMensagemGravada(jid),
  });

  // Reconciliador: nomes + buracos de histórico, no intervalo do painel.
  const reconciler = new Reconciler({
    coordenadorHistorico,
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    refreshGroups: () => gateway.refreshGroups(),
    lastActivityOf: (slug) => gateway.lastActivityOf(slug),
    fetchHistoryBefore: (jid, ancora) => gateway.fetchHistoryBefore(jid, ancora),
    watchedEntries: () => groupConfig.watchedEntries(),
    phoneOf: (userPart) => gateway.phoneOfContact(userPart),
    avatarUrl: (jid) => gateway.getAvatarUrl(jid),
    saveAvatarDm: (slug, url) => collector.saveAvatarDm(slug, url),
    backfillGrupos: () => backfillGrupos.resumo(),
    backfillEmAndamento: (jid) => backfillGrupos.emAndamento(jid),
    fundirDuplicatas: (canonico, duplicado, maxRecentMs) =>
      store.fundirDuplicatas(canonico, duplicado, maxRecentMs),
  });
  void reconciler.start();

  // Startup: retoma ciclos incompletos e agenda monitorados sem messages.jsonl.
  void backfillGrupos.agendarMonitorados(groupConfig.watchedEntries().map((e) => e.id));

  // Radar de sem-resposta: pendências + digest pro operador, no padrão do reconciler.
  const radar = new Radar({
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => antiFlood.enviarProtegido(jid, text),
    lastActivityOf: (slug) => gateway.lastActivityOf(slug),
    phoneOf: (userPart) => gateway.phoneOfContact(userPart),
    // Vigia de upstream do Baileys: commits novos na master / versão nova no npm → self-chat.
    upstream: {
      versaoInstalada: versaoBaileysInstalada(),
      buscar: () => buscarUpstream(globalThis.fetch, { token: env.AGENTE_GITHUB_TOKEN ?? null }),
    },
  });
  void radar.start();

  // Despacho: fila de decisões do operador (digest no self-chat + comandos ok/não).
  const despacho = new Despacho({
    dataDir: env.DATA_DIR,
    connected: () => conectado,
    selfJid: () => gateway.selfJid(),
    sendText: (jid, text) => antiFlood.enviarProtegido(jid, text),
    sendHumano: async (jid, texto, slug) => {
      await fila.enfileirar({ jid, slug, texto, origem: 'despacho' });
    },
    jidDoSlug: (slug) => {
      const dm = /^dm-(\d+)$/.exec(slug);
      if (dm?.[1]) return `${dm[1]}@s.whatsapp.net`;
      for (const [jid, s] of groupConfig.slugMap()) if (s === slug) return jid;
      return null;
    },
    github: env.AGENTE_GITHUB_TOKEN ? githubIssues(env.AGENTE_GITHUB_TOKEN) : null,
  });
  void despacho.start();

  // Quando a lista de grupos chega, mescla no arquivo e orienta o usuário.
  gateway.onGroups(async (groups) => {
    await groupConfig.sync(groups);
    setGroupSlugOverrides(groupConfig.slugMap());
    const watched = groupConfig.watchedCount();
    await status.setWatchedCount(watched);
    if (watched === 0) {
      logger.warn(
        `Nenhum grupo monitorado. Use o painel (Configurações › Gestão de grupos) ou edite ` +
          `"${env.GROUPS_CONFIG}" marcando "watch": true (recarrego sozinho, sem reiniciar).`,
      );
    } else {
      logger.info({ watched }, '🎯 Grupos monitorados ativos.');
    }
    // Atualiza a foto (avatar.jpg) só dos grupos monitorados, sequencial para
    // não estourar rate-limit. Grupos sem foto são ignorados silenciosamente.
    void refreshAvatars(gateway, collector, groupConfig, groups);
  });

  // Cada mensagem nova é entregue ao collector (fire-and-forget seguro).
  gateway.onMessage((msg) => {
    if (!msg.fromMe) {
      void status.recordInbound(msg.timestamp.toISOString());
    }
    if (!msg.historico) {
      antiFlood.observar(msg);
      void antiFlood.onMensagem(msg);
      void despacho.onMensagem(msg);
      fila.aoMensagem(msg);
    }
    void collector.handle(msg);
  });

  // Reações (emoji) também.
  gateway.onReaction((reaction) => {
    void collector.handleReaction(reaction);
  });

  // Confirmações de entrega/leitura das minhas mensagens.
  gateway.onReceipt((receipt) => {
    void collector.handleReceipt(receipt);
  });

  // Presença (digitando/online/visto por último) — estado efêmero, sidecar volátil.
  gateway.onPresence((p) => {
    collector.handlePresence(p);
    fila.aoPresenca(p);
  });

  // Enquetes: definição (opções) e votos decifrados.
  gateway.onPoll((poll) => {
    void collector.handlePoll(poll);
  });
  gateway.onPollVote((vote) => {
    void collector.handlePollVote(vote);
  });

  // Chamadas (offer/accept/reject/timeout) — linha de sistema no timeline.
  gateway.onCall((call) => {
    void collector.handleCall(call);
  });

  // Edição/remoção de mensagem recebida — sidecar aplicado na leitura.
  gateway.onEdit((edit) => {
    void collector.handleEdit(edit);
  });
  gateway.onDelete((del) => {
    void collector.handleDelete(del);
  });

  watchGroupsConfig(env.GROUPS_CONFIG, groupConfig, status, backfillGrupos);
  const server = startControlServer(
    gateway,
    env.CONTROL_PORT,
    [env.DATA_DIR, tmpdir()],
    reconciler,
    radar,
    fila,
    antiFlood,
  );
  registerShutdown(
    gateway,
    despacho,
    fila,
    backfillGrupos,
    reconciler,
    radar,
    presence,
    server,
    antiFlood,
  );

  logger.info('🚀 Coletor iniciando...');
  await gateway.start();
}

/**
 * Busca e salva a foto (avatar.jpg) de cada grupo monitorado, em sequência e
 * com uma pausa curta entre os pedidos para evitar rate-limit do WhatsApp.
 */
async function refreshAvatars(
  gateway: BaileysGateway,
  collector: Collector,
  groupConfig: GroupConfig,
  groups: GroupInfo[],
): Promise<void> {
  for (const g of groups) {
    if (!groupConfig.isWatched(g.id)) continue;
    const url = await gateway.getAvatarUrl(g.id);
    await collector.saveAvatar(g.id, g.name, url);
    await delay(400);
  }
}

/** Recarrega o groups.config.json quando o arquivo muda (sem reiniciar). */
function watchGroupsConfig(
  path: string,
  groupConfig: GroupConfig,
  status: StatusStore,
  backfill: BackfillGrupos,
): void {
  const target = resolve(path);
  const dir = dirname(target);
  const file = basename(target);
  let timer: NodeJS.Timeout | null = null;

  try {
    watch(dir, { persistent: false }, (_event, changed) => {
      if (changed !== file) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const antes = new Set(groupConfig.watchedEntries().map((e) => e.id));
        groupConfig
          .load()
          .then(async () => {
            setGroupSlugOverrides(groupConfig.slugMap());
            const watched = groupConfig.watchedCount();
            await status.setWatchedCount(watched);
            const depois = new Set(groupConfig.watchedEntries().map((e) => e.id));
            const ligados = gruposLigadosAgora(antes, depois);
            for (const jid of ligados) {
              await backfill.agendar(jid, { acabouDeLigar: true });
            }
            logger.info(
              { watched, backfill: ligados.length || undefined },
              '♻️  groups.config.json recarregado.',
            );
          })
          .catch((err) => logger.error({ err }, 'Falha ao recarregar groups.config.json.'));
      }, 250);
    });
  } catch (err) {
    logger.warn({ err }, 'Não foi possível observar groups.config.json (hot-reload off).');
  }
}

/** Encerramento limpo em SIGINT/SIGTERM. */
function registerShutdown(
  gateway: BaileysGateway,
  despacho: Despacho,
  fila: FilaEnvio,
  backfill: BackfillGrupos,
  reconciler: Reconciler,
  radar: Radar,
  presence: PresenceStore,
  server: import('node:http').Server,
  antiFlood: AntiFlood,
): void {
  let closing = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, '🛑 Encerrando...');
    backfill.stop();
    despacho.stop();
    reconciler.stop();
    radar.stop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await fila.parar();
    await gateway.stop();
    await presence.flush();
    await antiFlood.flush();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Erro fatal na inicialização.');
  process.exit(1);
});
