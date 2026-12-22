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
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Agendador } from './app/agendador.js';
import { AntiFlood } from './app/anti-flood.js';
import { Ausencia } from './app/ausencia.js';
import { BackfillGrupos } from './app/backfill-grupos.js';
import { gruposLigadosAgora } from './app/backfill-grupos-core.js';
import { Collector } from './app/collector.js';
import { CoordenadorHistorico } from './app/coordenador-historico.js';
import { CsatColetor } from './app/csat.js';
import { JobsStore } from './app/jobs.js';
import { arquivoCrm, chavesCrm, ehOptOut, estaComOptOut, registrarOptOut } from './app/optout.js';
import { Radar } from './app/radar.js';
import { Reconciler } from './app/reconciler.js';
import { ResolverRespostaManual, resolverViaPainel } from './app/resolver-resposta-manual.js';
import { criarRastreador, criarShutdown, fecharServidorComPrazo } from './app/shutdown.js';
import { SlaVigia } from './app/sla-vigia.js';
import { obterChavesVapid } from './app/web-push.js';
import { chaveDaConversa, env, ultimos4DoJid } from './config/env.js';
import { GroupConfig } from './config/groups.js';
import { startControlServer } from './control/server.js';
import type { GroupInfo } from './core/message.js';
import { FilaEnvio } from './humano/fila.js';
import { logger } from './logger.js';
import { AncorasGruposStore } from './storage/ancorasGruposStore.js';
import { FileStore } from './storage/fileStore.js';
import { adquirirLockInstancia, arquivoLockInstancia } from './storage/lock-instancia.js';
import {
  alertarDiscoSeCheio,
  aplicarRetencaoNoDataDir,
  limparTemporariosOrfaos,
} from './storage/manutencao.js';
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

  // Item 42: impede um segundo coletor manual (`node dist/index.js`) no mesmo
  // DATA_DIR, sem conflitar com o lock do supervisor (arquivo próprio).
  const liberarLock = adquirirLockInstancia(arquivoLockInstancia(env.DATA_DIR));
  process.once('exit', liberarLock);

  const groupConfig = new GroupConfig(env.GROUPS_CONFIG);
  await groupConfig.load();
  setGroupSlugOverrides(groupConfig.slugMap());

  void limparTemporariosOrfaos(env.DATA_DIR).catch(() => {});
  void alertarDiscoSeCheio(env.DATA_DIR, logger).catch(() => {});
  if (env.WAC_RETENCAO_DIAS > 0) {
    void aplicarRetencaoNoDataDir(env.DATA_DIR, Date.now() - env.WAC_RETENCAO_DIAS * 86_400_000)
      .then((r) => {
        logger.info(r, 'Retenção aplicada');
      })
      .catch((err) => logger.warn({ err }, 'Falha ao aplicar retenção.'));
  }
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
    status
      .setConnection(s.connection, s.qr, s.pairingCode, {
        pendingSyncDone: s.pendingSyncDone,
        disconnectReason: s.disconnectReason,
      })
      .catch((err) => logger.error({ err }, 'Falha ao gravar o status do coletor.'));
    // Identidade da linha (multi-linha): selo + últimos 4 do número próprio. Só na
    // linha principal o status fica sem os campos (byte-idêntico ao legado).
    if (s.connection === 'open') {
      status
        .setLinha(env.WAC_LINHA_ID, ultimos4DoJid(gateway.selfJid()))
        .catch((err) => logger.error({ err }, 'Falha ao gravar a linha no status do coletor.'));
    }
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
    equipeFile: env.WAC_TEAM_FILE,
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
  void obterChavesVapid(env.DATA_DIR, env.WAC_VAPID_FILE).catch((err) => {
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

  // Radar de sem-resposta: pendências para os selos do painel (sem enviar nada ao WhatsApp).
  const radar = new Radar({
    dataDir: env.DATA_DIR,
    lastActivityOf: (slug) => gateway.lastActivityOf(slug),
    phoneOf: (userPart) => gateway.phoneOfContact(userPart),
    linhaId: env.WAC_LINHA_ID,
    triageFile: env.WAC_TRIAGE_FILE,
  });
  void radar.start();

  // SLA por departamento: alerta interno em 80%/100% da meta de 1ª resposta.
  const slaVigia = new SlaVigia({
    dataDir: env.DATA_DIR,
    linhaId: env.WAC_LINHA_ID,
    triageFile: env.WAC_TRIAGE_FILE,
  });
  void slaVigia.start();

  // Quando a lista de grupos chega, mescla no arquivo e orienta o usuário.
  // EventEmitter ignora a promise do listener: qualquer falha (ex.: disco cheio)
  // vira rejeição não tratada e derruba o processo no Node 22. Logamos aqui.
  gateway.onGroups(async (groups) => {
    try {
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
    } catch (err) {
      logger.error({ err }, 'Falha ao processar a lista de grupos.');
    }
  });

  // Jobs agendáveis/aprováveis (ausência/boas-vindas): store + agendador no
  // padrão do Radar; a ausência decide na mensagem ao vivo e recheca na execução.
  // `aoFalhar` no store libera a janela de ausência consumida quando um job
  // `enviando` órfão vira `falha` no carregar (estado incerto após reinício).
  // A Ausencia é construída antes do carregar para o callback já estar ligado
  // (o construtor não lê disco; o estado é carregado sob demanda).
  let ausencia!: Ausencia;
  const jobs = new JobsStore(env.DATA_DIR, undefined, {
    aoFalhar: (job) => ausencia.aoFalhar(job),
  });
  ausencia = new Ausencia({
    dataDir: env.DATA_DIR,
    jobs,
    linhaId: env.WAC_LINHA_ID,
    triageFile: env.WAC_TRIAGE_FILE,
    equipeFile: env.WAC_TEAM_FILE,
  });
  await jobs.carregar();
  const csat = new CsatColetor({
    dataDir: env.DATA_DIR,
    triageFile: env.WAC_TRIAGE_FILE,
    linhaId: env.WAC_LINHA_ID,
  });
  const ultimoInboundPorSlug = new Map<string, number>();
  // Resposta pelo celular/web resolve a conversa no painel (como o botão Resolver).
  const resolverResposta = new ResolverRespostaManual({
    ultimoInboundMs: async (slug) =>
      Math.max(
        ultimoInboundPorSlug.get(slug) ?? 0,
        Date.parse((await ausencia.ultimoInboundEm(slug)) ?? '') || 0,
      ),
    corteAtualMs: async (slug) => {
      try {
        const triage = JSON.parse(
          await readFile(env.WAC_TRIAGE_FILE ?? join(env.DATA_DIR, '.triage.json'), 'utf8'),
        ) as { resolved?: Record<string, string> };
        return Date.parse(triage?.resolved?.[chaveDaConversa(slug)] ?? '') || 0;
      } catch {
        return 0;
      }
    },
    resolver: resolverViaPainel({
      porta: Number(process.env.PORT) || 3000,
      usuario: process.env.PANEL_USER,
      senha: process.env.PANEL_PASS,
      chave: (slug) => chaveDaConversa(slug),
    }),
    aoFalhar: (err, slug) =>
      logger.warn({ err, slug }, 'resolver por resposta manual: o painel não resolveu a conversa.'),
  });
  const agendador = new Agendador({
    jobs,
    fila,
    rechecar: async (job) => {
      if (job.tipo === 'ausencia') return ausencia.rechecar(job);
      if (job.tipo === 'posvenda') {
        // Opt-out registrado depois da criação (SAIR no chat ou botão no Hoje) cancela.
        const arquivo = arquivoCrm(env.DATA_DIR, env.WAC_CRM_FILE);
        const payload = job.payload ?? {};
        const candidatos = [
          ...(typeof payload.contatoId === 'string' ? [payload.contatoId] : []),
          ...chavesCrm(job.slug, env.WAC_LINHA_ID),
        ];
        const contatosArquivo = join(env.DATA_DIR, '.contacts.json');
        return (await estaComOptOut(arquivo, candidatos, contatosArquivo)) ? 'optout' : null;
      }
      if (job.tipo === 'csat') return csat.rechecar(job);
      if (job.tipo === 'followup-orcamento' || job.tipo === 'agendamento') {
        // Cliente escreveu depois da criação do follow-up → não cobra à toa.
        const emMemoria = ultimoInboundPorSlug.get(job.slug) ?? 0;
        const persistido = Date.parse((await ausencia.ultimoInboundEm(job.slug)) ?? '') || 0;
        return Math.max(emMemoria, persistido) > Date.parse(job.criadoEm)
          ? 'cliente_respondeu'
          : null;
      }
      return null;
    },
    antesDeEnviar: (job) => csat.antesDeEnviar(job),
    aoFalhar: (job) => ausencia.aoFalhar(job),
  });
  agendador.start();

  // Promessas em voo (handlers do gateway) rastreadas para o shutdown drenar.
  const rastreador = criarRastreador();

  // Cada mensagem nova é entregue ao collector (fire-and-forget seguro).
  gateway.onMessage((msg) => {
    if (!msg.fromMe) {
      rastreador.rastrear(
        status
          .recordInbound(msg.timestamp.toISOString())
          .catch((err) => logger.warn({ err }, 'status: falha ao registrar inbound.')),
      );
    }
    if (!msg.historico) {
      antiFlood.observar(msg);
      rastreador.rastrear(
        antiFlood
          .onMensagem(msg)
          .catch((err) => logger.warn({ err }, 'anti-flood: falha ao avaliar a mensagem.')),
      );
      fila.aoMensagem(msg);
      // CSAT (F7): resposta do cliente à pergunta aberta, só em DM.
      if (!msg.fromMe && msg.isDirect) {
        rastreador.rastrear(
          csat
            .aoMensagemRecebida({ slug: msg.conversationSlug, texto: msg.text })
            .catch((err) => logger.warn({ err }, 'csat: falha ao registrar a resposta.')),
        );
      }
      // Ausência/boas-vindas: DM sempre; grupo só com watch (mesmo filtro do collector).
      if (msg.isDirect || groupConfig.isWatched(msg.groupJid)) {
        const slug = msg.conversationSlug;
        if (!msg.fromMe) {
          ultimoInboundPorSlug.set(slug, msg.timestamp.getTime());
          if (ehOptOut(msg.text ?? '')) {
            rastreador.rastrear(
              registrarOptOut(
                arquivoCrm(env.DATA_DIR, env.WAC_CRM_FILE),
                chavesCrm(slug, env.WAC_LINHA_ID),
                msg.timestamp.toISOString(),
                join(env.DATA_DIR, '.contacts.json'),
              ).catch((err) => logger.warn({ err }, 'pós-venda: falha ao registrar opt-out.')),
            );
          }
          rastreador.rastrear(
            ausencia
              .registrarInbound(slug)
              .catch((err) => logger.warn({ err }, 'ausência: falha ao registrar inbound.')),
          );
          rastreador.rastrear(
            ausencia
              .aoMensagemRecebida({ slug, jid: msg.groupJid, sender: msg.sender })
              .catch((err) => logger.warn({ err }, 'ausência: falha ao avaliar a mensagem.')),
          );
        } else if (msg.origem === 'celular' || msg.origem === 'web' || msg.ator === 'painel') {
          if (msg.origem === 'celular' || msg.origem === 'web') {
            resolverResposta.aoResponder(slug, msg.timestamp);
          }
          rastreador.rastrear(
            ausencia
              .aoMensagemDaEquipe(slug)
              .catch((err) =>
                logger.warn({ err }, 'ausência: falha ao registrar resposta da equipe.'),
              ),
          );
        }
      }
    }
    rastreador.rastrear(
      collector
        .handle(msg)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar mensagem.')),
    );
  });

  // Reações (emoji) também.
  gateway.onReaction((reaction) => {
    rastreador.rastrear(
      collector
        .handleReaction(reaction)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar reação.')),
    );
  });

  // Confirmações de entrega/leitura das minhas mensagens.
  gateway.onReceipt((receipt) => {
    rastreador.rastrear(
      collector
        .handleReceipt(receipt)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar recibo.')),
    );
  });

  // Presença (digitando/online/visto por último) — estado efêmero, sidecar volátil.
  gateway.onPresence((p) => {
    collector.handlePresence(p);
    fila.aoPresenca(p);
  });

  // Enquetes: definição (opções) e votos decifrados.
  gateway.onPoll((poll) => {
    rastreador.rastrear(
      collector
        .handlePoll(poll)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar enquete.')),
    );
  });
  gateway.onPollVote((vote) => {
    rastreador.rastrear(
      collector
        .handlePollVote(vote)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar voto.')),
    );
  });

  // Chamadas (offer/accept/reject/timeout) — linha de sistema no timeline.
  gateway.onCall((call) => {
    rastreador.rastrear(
      collector
        .handleCall(call)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar chamada.')),
    );
  });

  // Edição/remoção de mensagem recebida — sidecar aplicado na leitura.
  gateway.onEdit((edit) => {
    rastreador.rastrear(
      collector
        .handleEdit(edit)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar edição.')),
    );
  });
  gateway.onDelete((del) => {
    rastreador.rastrear(
      collector
        .handleDelete(del)
        .catch((err) => logger.warn({ err }, 'collector: falha ao tratar remoção.')),
    );
  });

  watchGroupsConfig(env.GROUPS_CONFIG, groupConfig, status, backfillGrupos);
  const server = startControlServer(
    gateway,
    env.CONTROL_PORT,
    // Mídia já coletada de outra pasta (reenvio multi-linha) entra pelas pastas extras.
    [env.DATA_DIR, tmpdir(), ...env.CONTROL_ALLOWED_DIRS],
    reconciler,
    radar,
    fila,
    antiFlood,
    { store: jobs, aoDispensar: (job) => ausencia.aoJobDispensar(job) },
  );
  registerShutdown({
    gateway,
    fila,
    backfill: backfillGrupos,
    reconciler,
    radar,
    presence,
    server,
    antiFlood,
    agendador,
    slaVigia,
    resolverResposta,
    ancorasGrupos,
    status,
    rastreador,
    liberarLock,
  });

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
function registerShutdown(deps: {
  gateway: BaileysGateway;
  fila: FilaEnvio;
  backfill: BackfillGrupos;
  reconciler: Reconciler;
  radar: Radar;
  presence: PresenceStore;
  server: import('node:http').Server;
  antiFlood: AntiFlood;
  agendador?: Agendador;
  slaVigia?: SlaVigia;
  resolverResposta?: ResolverRespostaManual;
  ancorasGrupos: AncorasGruposStore;
  status: StatusStore;
  rastreador: ReturnType<typeof criarRastreador>;
  liberarLock?: () => void;
}): void {
  const shutdown = criarShutdown({
    parar: [
      () => deps.backfill.stop(),
      () => deps.reconciler.stop(),
      () => deps.radar.stop(),
      () => deps.slaVigia?.stop(),
      () => deps.agendador?.stop(),
      () => deps.resolverResposta?.parar(),
    ],
    pararAsync: [() => deps.fila.parar()],
    fecharServidor: () => fecharServidorComPrazo(deps.server, 2_500),
    aguardarEmVoo: () => deps.rastreador.aguardar(),
    flush: [
      () => deps.gateway.stop(),
      () => deps.presence.flush(),
      () => deps.antiFlood.flush(),
      () => deps.ancorasGrupos.flush(),
      () => deps.status.flushPendente(),
    ].concat(deps.liberarLock ? [async () => deps.liberarLock?.()] : []),
    log: (info, err) => {
      if (err) logger.error({ err }, info);
      else logger.info(info);
    },
  });
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error({ err }, 'Erro fatal na inicialização.');
  process.exit(1);
});
