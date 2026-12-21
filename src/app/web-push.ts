import { chmod, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as webpushMod from 'web-push';
import { chaveDaConversa, env } from '../config/env.js';
import { logger } from '../logger.js';
import { serializarArquivo, writeJsonAtomicNode } from '../storage/atomic.js';

const webpush = (webpushMod as unknown as { default?: typeof webpushMod }).default ?? webpushMod;

export interface ChavesVapid {
  publicKey: string;
  privateKey: string;
  subject: string;
}

interface PushSubscriptionRecord {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  usuario: string;
  userAgent?: string;
  criadoEm: string;
}

interface TriageMuted {
  muted?: Record<string, boolean>;
}

const ARQUIVO_VAPID = '.vapid-keys.json';
const ARQUIVO_SUBS = '.push-subscriptions.json';
const ARQUIVO_TRIAGE = '.triage.json';
const MAX_CONCORRENCIA = 5;
const TIMEOUT_MS = 5_000;

const cacheChaves = new Map<string, Promise<ChavesVapid>>();

function subjectPadrao(): string {
  return (process.env.VAPID_SUBJECT ?? '').trim() || 'mailto:notificacoes@wacrew.local';
}

/**
 * Obtém o par de chaves VAPID para Web Push.
 * Prioriza `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` do ambiente; se ausentes,
 * lê ou gera uma vez e persiste em `DATA_DIR/.vapid-keys.json` (modo 0o600).
 */
export function obterChavesVapid(dataDir: string, vapidFile?: string): Promise<ChavesVapid> {
  const pubEnv = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
  const privEnv = (process.env.VAPID_PRIVATE_KEY ?? '').trim();
  if (pubEnv && privEnv) {
    return Promise.resolve({ publicKey: pubEnv, privateKey: privEnv, subject: subjectPadrao() });
  }
  // Multi-linha: o arquivo pode morar na raiz do painel (WAC_VAPID_FILE) — uma
  // inscrição do navegador vale para todas as linhas, com as mesmas chaves.
  const caminho = vapidFile ?? join(dataDir, ARQUIVO_VAPID);
  const existente = cacheChaves.get(caminho);
  if (existente) return existente;

  const tarefa = (async (): Promise<ChavesVapid> => {
    let raw: Partial<ChavesVapid> | undefined;
    try {
      raw = JSON.parse(await readFile(caminho, 'utf8')) as Partial<ChavesVapid>;
    } catch (err) {
      // Só a ausência do arquivo gera um par novo. Arquivo corrompido/ilegível é
      // erro logado: sobrescrever invalidaria todas as inscrições existentes.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.error({ err, caminho }, 'Arquivo VAPID inválido: não regenerando as chaves.');
        throw err;
      }
    }
    if (raw) {
      if (
        typeof raw.publicKey === 'string' &&
        raw.publicKey &&
        typeof raw.privateKey === 'string' &&
        raw.privateKey
      ) {
        return {
          publicKey: raw.publicKey,
          privateKey: raw.privateKey,
          subject: typeof raw.subject === 'string' && raw.subject ? raw.subject : subjectPadrao(),
        };
      }
      const err = new Error(`Arquivo VAPID sem chaves válidas: ${caminho}`);
      logger.error({ caminho }, 'Arquivo VAPID sem chaves válidas: não regenerando.');
      throw err;
    }
    const geradas = webpush.generateVAPIDKeys();
    const chaves: ChavesVapid = {
      publicKey: geradas.publicKey,
      privateKey: geradas.privateKey,
      subject: subjectPadrao(),
    };
    await writeJsonAtomicNode(caminho, chaves);
    await chmod(caminho, 0o600).catch(() => {});
    return chaves;
  })();

  cacheChaves.set(caminho, tarefa);
  tarefa.catch(() => cacheChaves.delete(caminho));
  return tarefa;
}

export function limparCacheVapid(): void {
  cacheChaves.clear();
}

async function estaSilenciado(slug: string, linhaId: string, triageFile: string): Promise<boolean> {
  try {
    const t = JSON.parse(await readFile(triageFile, 'utf8')) as TriageMuted;
    // Só a chave da linha: principal = slug puro (legado); nas demais, o slug puro
    // é a conversa homônima da principal e não pode silenciar esta linha.
    return Boolean(t?.muted?.[chaveDaConversa(slug, linhaId)]);
  } catch {
    return false;
  }
}

async function lerSubscriptions(arquivo: string): Promise<PushSubscriptionRecord[]> {
  try {
    const parsed = JSON.parse(await readFile(arquivo, 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as PushSubscriptionRecord[]) : [];
  } catch {
    return [];
  }
}

async function removerExpiradas(arquivo: string, endpoints: Set<string>): Promise<void> {
  if (endpoints.size === 0) return;
  try {
    // Releia e filtre dentro do lock: o painel pode ter inscrito endpoints novos nesse meio-tempo.
    await serializarArquivo(arquivo, async () => {
      const atuais = await lerSubscriptions(arquivo);
      const restantes = atuais.filter((s) => !endpoints.has(s.endpoint));
      if (restantes.length < atuais.length) {
        await writeJsonAtomicNode(arquivo, restantes);
      }
    });
  } catch {
    /* melhor esforço */
  }
}

export interface EventoPushMensagem {
  slug: string;
  titulo: string;
  texto: string;
}

/**
 * Dispara notificações Web Push para todos os dispositivos inscritos quando chega
 * uma mensagem nova em tempo real (não-fromMe, não-histórico, não-silenciada).
 */
export interface OpcoesPushLinha {
  /** Linha multi-linha deste processo; default o `WAC_LINHA_ID` do ambiente. */
  linhaId?: string;
  /** `.triage.json` global do painel; default `WAC_TRIAGE_FILE` ou o do DATA_DIR. */
  triageFile?: string;
  /** Inscrições na raiz do painel; default `WAC_PUSH_SUBS_FILE` ou as do DATA_DIR. */
  subsFile?: string;
  /** Chaves VAPID na raiz do painel; default `WAC_VAPID_FILE` ou as do DATA_DIR. */
  vapidFile?: string;
}

export async function dispararWebPushCollector(
  dataDir: string,
  evento: EventoPushMensagem,
  enviar: typeof webpush.sendNotification = webpush.sendNotification.bind(webpush),
  optsLinha: OpcoesPushLinha = {},
): Promise<void> {
  const linhaId = optsLinha.linhaId ?? env.WAC_LINHA_ID;
  const triageFile = optsLinha.triageFile ?? env.WAC_TRIAGE_FILE ?? join(dataDir, ARQUIVO_TRIAGE);
  const subsFile = optsLinha.subsFile ?? env.WAC_PUSH_SUBS_FILE ?? join(dataDir, ARQUIVO_SUBS);
  const subs = await lerSubscriptions(subsFile);
  if (subs.length === 0) return;
  if (await estaSilenciado(evento.slug, linhaId, triageFile)) return;

  const chaves = await obterChavesVapid(dataDir, optsLinha.vapidFile ?? env.WAC_VAPID_FILE);
  const chave = chaveDaConversa(evento.slug, linhaId);
  const payload = JSON.stringify({
    title: evento.titulo,
    body: evento.texto.slice(0, 180) || 'Nova mensagem recebida',
    url: `/g/${encodeURIComponent(chave)}`,
    tag: `wac-${chave}`,
  });

  const expiradas = new Set<string>();
  const opcoes = {
    vapidDetails: {
      subject: chaves.subject,
      publicKey: chaves.publicKey,
      privateKey: chaves.privateKey,
    },
    timeout: TIMEOUT_MS,
  };

  for (let i = 0; i < subs.length; i += MAX_CONCORRENCIA) {
    const lote = subs.slice(i, i + MAX_CONCORRENCIA);
    await Promise.allSettled(
      lote.map(async (sub) => {
        try {
          await enviar({ endpoint: sub.endpoint, keys: sub.keys }, payload, opcoes);
        } catch (err: unknown) {
          const status = (err as { statusCode?: number })?.statusCode;
          if (status === 404 || status === 410) {
            expiradas.add(sub.endpoint);
          }
        }
      }),
    );
  }

  await removerExpiradas(subsFile, expiradas);
}
