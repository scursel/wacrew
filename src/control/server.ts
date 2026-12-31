import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative, resolve, sep } from 'node:path';
import type { AntiFlood } from '../app/anti-flood.js';
import type { Regime } from '../app/anti-flood-core.js';
import type { JobEnvio, JobsStore, TipoJob } from '../app/jobs.js';
import { env } from '../config/env.js';
import type { MetaEnvio, OutboundMedia } from '../core/message.js';
import type { WhatsAppGateway } from '../core/ports.js';
import { type FilaEnvio, resumoTicket } from '../humano/fila.js';
import { RecusaEnvio, type Ticket } from '../humano/fila-core.js';
import { logger } from '../logger.js';
import { slugify } from '../storage/paths.js';
import { criarResolvedorDeJid, NumeroInexistente } from '../whatsapp/jid-canonico.js';
import { DownloadError, downloadPublicUrl } from './safe-url.js';

/** Teto de download do /send-media-url (16 MB) — evita estourar a RAM do container. */
const MAX_MEDIA_URL_BYTES = 16 * 1024 * 1024;

/** `decodeURIComponent` que devolve null em vez de lançar com escape malformado (`%E0`). */
function decodificar(s: string): string | null {
  try {
    return decodeURIComponent(s);
  } catch {
    return null;
  }
}

/** True se `path` (resolvido) está dentro de algum diretório permitido. */
function isWithin(path: string, allowedDirs: string[]): boolean {
  const abs = resolve(path);
  return allowedDirs.some((dir) => abs === dir || abs.startsWith(dir + sep));
}

/** Carimbo de quem mandou pelo painel; qualquer outra coisa é ignorada. */
function metaDoCorpo(b: { ator?: unknown; usuario?: unknown }): MetaEnvio | undefined {
  return b.ator === 'painel' && typeof b.usuario === 'string' && b.usuario
    ? { ator: 'painel', usuario: b.usuario }
    : undefined;
}

interface SendBody {
  versaoContato?: number;
  jid?: string;
  text?: string;
  mentions?: string[];
  humano?: boolean;
  ator?: string;
  usuario?: string;
  slug?: string;
  typos?: boolean;
  umBalao?: boolean;
  /** Balões explícitos (um item = um balão); `text` vira opcional. */
  baloes?: string[];
  urgencia?: 'agora' | 'normal' | 'calma';
  /** id de mensagem recebida a citar no 1º balão. */
  citar?: string;
  /** true = segura a resposta até a entrega terminar (formato v1). */
  aguardar?: boolean;
  /** Mesma chave desde a primeira tentativa até o reenvio. */
  idempotencia?: string;
  decorrido_s?: number;
  latenciaMaxima_s?: number;
  tempoHumano_s?: number;
}

interface EditBody {
  jid?: string;
  msgId?: string;
  text?: string;
}

interface ReactBody {
  jid?: string;
  msgId?: string;
  participant?: string;
  fromMe?: boolean;
  emoji?: string;
}

interface SendMediaBody {
  ator?: string;
  usuario?: string;
  jid?: string;
  kind?: string;
  path?: string;
  caption?: string;
  fileName?: string;
  mimetype?: string;
  quotedId?: string;
  /** Mesma chave desde a primeira tentativa até o reenvio. */
  idempotencia?: string;
}

interface DeleteBody {
  jid?: string;
  msgId?: string;
  participant?: string;
  fromMe?: boolean;
}

interface CheckNumberBody {
  number?: string;
}

interface ProfileNameBody {
  name?: string;
}
interface ProfileStatusBody {
  status?: string;
}
interface ProfilePictureBody {
  path?: string;
}

const MEDIA_KINDS = new Set(['image', 'document', 'audio', 'video', 'gif']);

/**
 * Valida o body de /send-media e monta a OutboundMedia.
 * Retorna `{ error }` com a mensagem do primeiro problema encontrado.
 */
function parseOutboundMedia(
  body: SendMediaBody,
  allowedDirs: string[],
): { media: OutboundMedia } | { error: string } {
  const { jid, kind, path, caption, fileName, mimetype } = body;
  if (!jid || !kind || !path) return { error: 'jid, kind e path são obrigatórios' };
  if (!MEDIA_KINDS.has(kind)) {
    return { error: 'kind deve ser image, document, audio, video ou gif' };
  }
  // Segurança: o path tem que estar dentro de um diretório permitido (DATA_DIR / tmp).
  // Sem isso, qualquer processo local que alcance :4310 exfiltraria arquivo arbitrário.
  if (!isWithin(path, allowedDirs)) return { error: 'path fora do diretório permitido' };
  if (!existsSync(path)) return { error: `arquivo não encontrado: ${path}` };
  const dataDir = allowedDirs[0];
  if (dataDir) {
    const oculto = (root: string, target: string) => {
      const rel = relative(root, target);
      return (
        rel !== '' &&
        !rel.startsWith(`..${sep}`) &&
        rel !== '..' &&
        rel.split(sep).some((part) => part.startsWith('.'))
      );
    };
    if (oculto(dataDir, resolve(path)) || oculto(realpathSync(dataDir), realpathSync(path))) {
      return { error: 'arquivos ocultos do diretório de dados não são permitidos' };
    }
  }
  if (
    !isWithin(
      realpathSync(path),
      allowedDirs.map((dir) => {
        try {
          return realpathSync(dir);
        } catch {
          return dir;
        }
      }),
    )
  )
    return { error: 'path fora do diretório permitido' };
  switch (kind) {
    case 'image':
      return { media: { kind: 'image', path, caption } };
    case 'video':
      return { media: { kind: 'video', path, caption } };
    case 'gif':
      return { media: { kind: 'gif', path, caption } };
    case 'audio':
      return { media: { kind: 'audio', path } };
    case 'document':
      if (!fileName) return { error: 'fileName é obrigatório para document' };
      return { media: { kind: 'document', path, fileName, mimetype, caption } };
    default:
      return { error: 'kind inválido' };
  }
}

/** JSON inválido ou malformado no corpo: vira 400. */
class BadRequest extends Error {}
/** Corpo acima do limite: vira 413. */
class PayloadTooLarge extends Error {}

const LIMITE_JSON_BYTES = 1_000_000;

/** Status HTTP de um erro de handler: 400/413 pros erros de corpo, `padrao` pro resto. */
function statusDeErro(err: unknown, padrao: number): number {
  if (err instanceof PayloadTooLarge) return 413;
  if (err instanceof BadRequest) return 400;
  return padrao;
}

function readJson(req: import('node:http').IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = [];
    let bytes = 0;
    req.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > LIMITE_JSON_BYTES) {
        // Para de acumular: o corpo é descartado e a resposta 413 fecha a conexão.
        req.removeAllListeners('data');
        req.removeAllListeners('end');
        reject(new PayloadTooLarge('payload muito grande'));
        return;
      }
      partes.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(partes).toString('utf8');
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new BadRequest('JSON inválido'));
      }
    });
    req.on('error', reject);
  });
}

interface SendMediaUrlBody {
  jid?: string;
  url?: string;
  kind?: string;
  fileName?: string;
  caption?: string;
}

/**
 * Abas concorrentes compartilham o resultado, inclusive uma falha. Só um novo
 * pedido após a falha pode repetir o envio. O sucesso fica guardado por 10 min.
 */
const enviosPorChave = new Map<string, { inicio: number; em: number; conclusao: Promise<void> }>();
const IDEMPOTENCIA_TTL_MS = 10 * 60_000;

export async function comIdempotencia(
  chave: string | undefined,
  enviar: () => Promise<void> | false,
): Promise<'enviado' | 'duplicado' | 'recusado'> {
  if (chave) {
    const agora = Date.now();
    for (const [k, v] of enviosPorChave) {
      if (agora - v.em > IDEMPOTENCIA_TTL_MS) enviosPorChave.delete(k);
    }
    const anterior = enviosPorChave.get(chave);
    if (anterior) {
      await anterior.conclusao;
      return 'duplicado';
    }
  }
  const inicio = Date.now();
  const conclusao = enviar();
  if (conclusao === false) return 'recusado';
  const envio = { inicio, em: Infinity, conclusao };
  if (chave) enviosPorChave.set(chave, envio);
  try {
    await envio.conclusao;
    envio.em = Date.now();
    return 'enviado';
  } catch (erro) {
    if (chave) enviosPorChave.delete(chave);
    throw erro;
  }
}

/** Uma mensagem já achatada para consumo externo (ex.: painel do Radar). */
interface ConversationMessage {
  fromMe: boolean;
  text: string;
  timestamp: number;
  author: string | null;
}

/**
 * Lê as últimas `limit` mensagens de uma conversa (grupo ou DM) direto do
 * messages.jsonl do slug. Conversa inexistente (ex.: lead que ainda não
 * respondeu) devolve lista vazia. Não aplica edições/deletes — é uma leitura
 * simples para exibição, não a fonte canônica do painel.
 */
export async function readRecentMessages(
  dataDir: string,
  slug: string,
  limit: number,
): Promise<ConversationMessage[]> {
  const file = join(dataDir, slug, 'messages.jsonl');
  if (!existsSync(file)) return [];
  const raw = await readFile(file, 'utf8');
  const lines = raw.split('\n').filter((line) => line.trim());
  const recent = lines.slice(-limit);
  const messages: ConversationMessage[] = [];
  for (const line of recent) {
    try {
      const record = JSON.parse(line) as {
        fromMe?: boolean;
        text?: string;
        timestamp?: string;
        senderName?: string;
      };
      messages.push({
        fromMe: record.fromMe === true,
        text: record.text ?? '',
        timestamp: record.timestamp ? Date.parse(record.timestamp) : 0,
        author: record.senderName ?? null,
      });
    } catch {
      // linha corrompida — ignora e segue.
    }
  }
  return messages;
}

/**
 * API de controle local (apenas 127.0.0.1) para o painel/MCP pedirem envios.
 * O coletor é o único processo com a conexão do WhatsApp, então ele envia.
 */
export interface JobsControleDeps {
  store: JobsStore;
  /** Chamado ao dispensar (ex.: ausência marca a janela como consumida). */
  aoDispensar?(job: JobEnvio): Promise<void> | void;
}

export function startControlServer(
  gateway: WhatsAppGateway,
  port: number,
  allowedDirs: string[],
  reconciler?: { tickNow(motivo: 'auto' | 'manual'): Promise<unknown> },
  radar?: { tickNow(motivo: 'auto' | 'manual'): Promise<unknown> },
  fila?: FilaEnvio,
  antiFlood?: AntiFlood,
  jobsDeps?: JobsControleDeps,
): import('node:http').Server {
  const allowed = allowedDirs.map((d) => resolve(d));
  // Ticket que fechou sem nada enviado (interrompido por mensagem nova, pelo
  // operador, por falha ou cancelado) devolve a vaga do anti-flood. Sem isso,
  // cada tentativa derrubada contava como envio e, num grupo movimentado,
  // poucas tentativas esgotavam o ritmo do chat: 429 sem nenhum chat bloqueado.
  if (fila && antiFlood) {
    fila.on('entrega', (t: Ticket) => {
      if (t.enviados === 0 && (t.estado === 'interrompido' || t.estado === 'cancelado')) {
        antiFlood.estornar(t.id);
      }
    });
  }
  const resolverJid = criarResolvedorDeJid((numero) => gateway.checkNumber(numero));
  const instancia = randomUUID();
  const chaveEnvio = (rota: string, jid: string, body: SendBody) =>
    typeof body.idempotencia === 'string' && body.idempotencia
      ? JSON.stringify([
          instancia,
          rota,
          jid,
          metaDoCorpo(body)?.usuario,
          body.versaoContato,
          body.idempotencia,
        ])
      : undefined;
  /** Rotas mutantes sensíveis: `/reset-session`, `/reconnect`, `/pair-code`, `/profile/*`.
   * Exigem Bearer válido (fail closed: sem token configurado ou token errado, 401). */
  const rotaMutanteComToken = (req: IncomingMessage): boolean => {
    if (req.method !== 'POST') return false;
    const url = req.url?.split('?')[0] ?? '';
    return (
      url === '/reset-session' ||
      url === '/reconnect' ||
      url === '/pair-code' ||
      url.startsWith('/profile/')
    );
  };
  const tokenConfere = (recebido: string, esperado: string): boolean => {
    const a = createHash('sha256').update(recebido).digest();
    const b = createHash('sha256').update(`Bearer ${esperado}`).digest();
    return timingSafeEqual(a, b) && recebido === `Bearer ${esperado}`;
  };
  const atender = (req: IncomingMessage, res: ServerResponse) => {
    const json = (code: number, body: unknown) => {
      res.writeHead(code, {
        'content-type': 'application/json',
        ...(code === 413 ? { connection: 'close' } : {}),
      });
      res.end(JSON.stringify(body));
    };

    const tokenEsperado = process.env.CONTROL_TOKEN?.trim();
    if (rotaMutanteComToken(req)) {
      // Fail closed: sem CONTROL_TOKEN configurado (nem fallback para env do coletor)
      // a rota nega — o bind local é atenuante, não autorização.
      const esperado = tokenEsperado || process.env.COLLECTOR_CONTROL_TOKEN?.trim() || '';
      if (!esperado || !tokenConfere(req.headers.authorization ?? '', esperado)) {
        json(401, { error: 'não autorizado' });
        return;
      }
    }

    /** Anti-flood: true = pode enviar; false = já respondeu 429 com o motivo. */
    const passaAntiFlood = (p: {
      jid: string;
      regime: Regime;
      citar?: string;
      slug?: string;
      texto?: string;
      ignorarTicket?: string;
    }): boolean => {
      if (!antiFlood) return true;
      const d = antiFlood.verificar(p);
      if (d.ok) return true;
      const requerRevisao = d.regra === 'bloqueado';
      const liberar = {
        tool: 'liberar_anti_flood',
        args: { grupo: p.jid },
        api: { metodo: 'POST', rota: '/api/anti-flood', corpo: { alvo: p.jid } },
      };
      json(429, {
        error:
          `anti-flood (${d.regra}): ${d.mensagem} Nada foi enviado.` +
          (requerRevisao
            ? ` requer_revisao=true. Se a revisão confirmar uma resposta pendente, libere só este chat com ` +
              `liberar_anti_flood(${JSON.stringify(liberar.args)}) ou POST /api/anti-flood ` +
              `${JSON.stringify(liberar.api.corpo)}.`
            : ''),
        anti_flood: {
          regra: d.regra,
          requer_revisao: requerRevisao,
          limite: d.limite,
          atual: d.atual,
          ...(d.liberaEm ? { libera_em: new Date(d.liberaEm).toISOString() } : {}),
          ...(requerRevisao
            ? {
                ler: { tool: 'ler_mensagens', args: { grupo: p.slug ?? p.jid, limite: 20 } },
                liberar,
                orientacao:
                  'Confira as mensagens recentes e o que já saiu. Se há uma resposta legítima pendente, ' +
                  'libere só este chat sem pedir aprovação de desbloqueio e faça uma tentativa, ' +
                  'respeitando o modo de envio do chat. ' +
                  'Se a conta estiver repetindo respostas ou respondendo o histórico em sequência, mantenha o bloqueio.',
              }
            : {}),
        },
      });
      return false;
    };

    // Só um envio novo consulta o limite e ocupa uma vaga. Repetições herdam o resultado.
    const enviarDireto = async (
      body: SendBody | SendMediaBody,
      pedido: Parameters<typeof passaAntiFlood>[0],
      enviar: () => Promise<void>,
    ) => {
      const rota = req.url ?? '';
      const chave = chaveEnvio(rota, pedido.jid, body);
      const resultado = await comIdempotencia(chave, () => {
        if (!passaAntiFlood(pedido)) return false;
        const ticket = randomUUID();
        antiFlood?.registrar({
          jid: pedido.jid,
          regime: pedido.regime,
          citou: !!pedido.citar,
          ticket,
        });
        return enviar().catch((erro) => {
          antiFlood?.estornar(ticket);
          throw erro;
        });
      });
      if (resultado === 'recusado') return null;
      const recibo = chave && enviosPorChave.get(chave);
      if (!recibo) return {};
      // O painel pode consultar pelo número digitado mesmo se o WhatsApp corrigiu o nono dígito.
      if (body.jid && body.jid !== pedido.jid) {
        const original = chaveEnvio(rota, body.jid, body);
        if (original) enviosPorChave.set(original, recibo);
      }
      return {
        iniciadoEm: recibo.inicio,
        ...(resultado === 'duplicado' ? { duplicado: true } : {}),
      };
    };

    // O histórico pode ter chegado antes da confirmação. Esta consulta nunca dispara um envio.
    if (req.method === 'POST' && req.url === '/confirmar-envio') {
      readJson(req)
        .then((parsed) => {
          const body = (parsed ?? {}) as SendBody & { rota?: string };
          const { rota, jid } = body;
          if (
            (rota !== '/send' && rota !== '/send-media') ||
            typeof jid !== 'string' ||
            !metaDoCorpo(body)
          ) {
            json(400, { error: 'consulta inválida' });
            return;
          }
          const chave = chaveEnvio(rota, jid, body);
          const envio = chave && enviosPorChave.get(chave);
          if (!envio || !Number.isFinite(envio.em) || Date.now() - envio.em > IDEMPOTENCIA_TTL_MS) {
            json(404, { error: 'envio sem confirmação' });
            return;
          }
          json(200, { ok: true, duplicado: true, iniciadoEm: envio.inicio });
        })
        .catch((err) => json(statusDeErro(err, 400), { error: 'consulta inválida' }));
      return;
    }

    if (req.method === 'GET' && req.url === '/health') {
      json(200, { ok: true });
      return;
    }

    if (req.method === 'POST' && req.url === '/reconnect') {
      void (async () => {
        if (!gateway.reconnect) {
          json(501, { error: 'reconexão manual indisponível neste gateway' });
          return;
        }
        await gateway.reconnect();
        json(200, { ok: true });
      })().catch((err) => {
        logger.error({ err }, 'Falha ao reconectar WhatsApp via control server.');
        json(500, { error: err instanceof Error ? err.message : String(err) });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/reset-session') {
      void (async () => {
        if (!gateway.resetSession) {
          json(501, { error: 'reset de sessão indisponível neste gateway' });
          return;
        }
        await gateway.resetSession();
        json(200, { ok: true });
      })().catch((err) => {
        logger.error({ err }, 'Falha ao encerrar sessão / gerar novo QR via control server.');
        json(500, { error: err instanceof Error ? err.message : String(err) });
      });
      return;
    }

    if (req.method === 'POST' && req.url === '/history') {
      void (async () => {
        const body = (await readJson(req)) as {
          slug?: unknown;
          jid?: unknown;
          count?: unknown;
          anchor?: {
            id?: unknown;
            timestampMs?: unknown;
            fromMe?: unknown;
            sender?: unknown;
          };
        };
        const slug = body?.slug;
        if (
          typeof slug !== 'string' ||
          !slug.trim() ||
          slug.includes('/') ||
          slug.includes('\\') ||
          slug.includes('..')
        ) {
          json(400, { ok: false, error: 'slug inválido' });
          return;
        }
        let anchor = body.anchor;
        let diskJid: string | undefined;
        if (!anchor) {
          let raw: string;
          try {
            raw = await readFile(join(env.DATA_DIR, slug, 'messages.jsonl'), 'utf8');
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
            raw = '';
          }
          for (const line of raw.split('\n')) {
            try {
              const record = JSON.parse(line) as {
                id?: string;
                timestamp?: string;
                fromMe?: boolean;
                sender?: string;
                groupJid?: string;
              };
              const timestampMs = Date.parse(record.timestamp ?? '');
              if (
                record.id &&
                Number.isFinite(timestampMs) &&
                (!anchor || timestampMs < (anchor.timestampMs as number))
              ) {
                anchor = {
                  id: record.id,
                  timestampMs,
                  fromMe: record.fromMe === true,
                  sender: record.sender ?? '',
                };
                diskJid = record.groupJid;
              }
            } catch {
              /* linha inválida */
            }
          }
        }
        if (!anchor) {
          json(400, {
            ok: false,
            error: 'conversa sem mensagem âncora para buscar histórico anterior',
          });
          return;
        }
        if (
          typeof anchor.id !== 'string' ||
          !anchor.id ||
          typeof anchor.timestampMs !== 'number' ||
          !Number.isFinite(anchor.timestampMs) ||
          !Number.isFinite(new Date(anchor.timestampMs).getTime()) ||
          typeof anchor.fromMe !== 'boolean' ||
          typeof anchor.sender !== 'string'
        ) {
          json(400, { ok: false, error: 'âncora inválida' });
          return;
        }
        const digits = /^dm-(\d+)$/.exec(slug)?.[1];
        const jid =
          (typeof body.jid === 'string' && body.jid) ||
          diskJid ||
          (digits ? `${digits}@s.whatsapp.net` : undefined);
        if (!jid) {
          json(400, {
            ok: false,
            error: 'não foi possível determinar o JID da conversa',
          });
          return;
        }
        const count =
          typeof body.count === 'number' && Number.isFinite(body.count)
            ? Math.max(1, Math.min(100, Math.trunc(body.count)))
            : 50;
        const ok = await gateway.fetchHistoryBefore(
          jid,
          {
            id: anchor.id,
            timestampMs: anchor.timestampMs,
            fromMe: anchor.fromMe,
            sender: anchor.sender,
          },
          count,
        );
        if (!ok) {
          json(503, { ok: false, error: 'WhatsApp desconectado' });
          return;
        }
        json(200, {
          ok: true,
          requested: true,
          slug,
          anchorId: anchor.id,
          anchorTimestamp: new Date(anchor.timestampMs).toISOString(),
        });
      })().catch((err: unknown) =>
        json(500, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        }),
      );
      return;
    }

    // Dispara um ciclo do reconciliador fora de hora (o painel usa no "agora").
    if (req.method === 'POST' && req.url === '/reconcile') {
      if (!reconciler) {
        json(503, { error: 'reconciliador indisponível' });
        return;
      }
      reconciler
        .tickNow('manual')
        .then((resumo) => json(200, { ok: true, resumo }))
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'falhou' }));
      return;
    }

    // Dispara um tick do radar de sem-resposta fora de hora (painel usa no "agora").
    if (req.method === 'POST' && req.url === '/radar') {
      if (!radar) {
        json(503, { error: 'radar indisponível' });
        return;
      }
      radar
        .tickNow('manual')
        .then((resumo) => json(200, { ok: true, resumo }))
        .catch((err) => json(500, { error: err instanceof Error ? err.message : 'falhou' }));
      return;
    }

    if (req.method === 'POST' && req.url === '/check-number') {
      readJson(req)
        .then(async (parsed) => {
          const { number } = (parsed ?? {}) as CheckNumberBody;
          const digits = (number ?? '').replace(/\D/g, '');
          if (!digits) {
            json(400, { error: 'number é obrigatório (dígitos com DDI)' });
            return;
          }
          const result = await gateway.checkNumber(digits);
          logger.info({ exists: result.exists }, '🔎 Número verificado via API de controle.');
          json(200, result);
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/pair-code') {
      readJson(req)
        .then(async (parsed) => {
          const { number } = (parsed ?? {}) as CheckNumberBody;
          const digits = (number ?? '').replace(/\D/g, '');
          if (!digits) {
            json(400, { error: 'number é obrigatório (dígitos com DDI)' });
            return;
          }
          const code = await gateway.requestPairingCode(digits);
          logger.info('🔗 Código de pareamento gerado via API de controle.');
          json(200, { ok: true, code });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    // Leitura da conversa (grupo ou DM). Slug de DM = dm-<handle-do-jid>.
    if (req.method === 'GET' && req.url?.startsWith('/messages/')) {
      const path = req.url.split('?')[0] ?? '';
      const rawSlug = path.slice('/messages/'.length);
      const slug = rawSlug ? (decodificar(rawSlug) ?? '') : '';
      if (!slug || slug.includes('/') || slug.includes('..')) {
        json(400, { error: 'slug inválido' });
        return;
      }
      readRecentMessages(env.DATA_DIR, slug, 30)
        .then((messages) => json(200, { messages }))
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    // Envia mídia a partir de uma URL pública (baixa pra tmp e envia). Evita
    // expor o filesystem como o /send-media cru (que aceita path local).
    if (req.method === 'POST' && req.url === '/send-media-url') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, url, kind, fileName, caption } = (parsed ?? {}) as SendMediaUrlBody;
          if (!jid || !url || !kind) {
            json(400, { error: 'jid, url e kind são obrigatórios' });
            return;
          }
          if (!MEDIA_KINDS.has(kind)) {
            json(400, {
              error: 'kind deve ser image, document, audio, video ou gif',
            });
            return;
          }
          const destino = await resolverJid(jid);
          let buffer: Buffer;
          try {
            buffer = await downloadPublicUrl(url, { maxBytes: MAX_MEDIA_URL_BYTES });
          } catch (e) {
            if (e instanceof DownloadError) json(e.status, { error: e.message });
            else throw e;
            return;
          }
          if (!passaAntiFlood({ jid: destino.jid, regime: 'automacao', texto: caption })) return;
          const reserva = randomUUID();
          antiFlood?.registrar({
            jid: destino.jid,
            regime: 'automacao',
            citou: false,
            ticket: reserva,
          });
          const tmpPath = resolve(tmpdir(), `wac-${slugify(fileName ?? 'anexo')}-${randomUUID()}`);
          try {
            await writeFile(tmpPath, buffer);
            const media: OutboundMedia =
              kind === 'document'
                ? {
                    kind: 'document',
                    path: tmpPath,
                    fileName: fileName ?? 'documento.pdf',
                    caption,
                  }
                : kind === 'audio'
                  ? { kind: 'audio', path: tmpPath }
                  : kind === 'video'
                    ? { kind: 'video', path: tmpPath, caption }
                    : kind === 'gif'
                      ? { kind: 'gif', path: tmpPath, caption }
                      : { kind: 'image', path: tmpPath, caption };
            await gateway.sendMedia(destino.jid, media);
            logger.info(
              { kind, jid: destino.jid },
              '📎🔗 Mídia (via URL) enviada via API de controle.',
            );
            json(200, {
              ok: true,
              jid: destino.jid,
              ...(destino.corrigidoDe ? { jid_corrigido_de: destino.corrigidoDe } : {}),
            });
          } catch (err) {
            antiFlood?.estornar(reserva);
            throw err;
          } finally {
            await unlink(tmpPath).catch(() => {});
          }
        })
        .catch((err) =>
          json(err instanceof NumeroInexistente ? 400 : statusDeErro(err, 500), {
            error: err instanceof Error ? err.message : 'erro',
          }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/send') {
      readJson(req)
        .then(async (parsed) => {
          const {
            jid: jidPedido,
            mentions,
            humano,
            slug: slugPedido,
            typos,
            umBalao,
          } = (parsed ?? {}) as SendBody;
          const body = (parsed ?? {}) as SendBody;
          const baloes = Array.isArray(body.baloes)
            ? body.baloes.filter((b): b is string => typeof b === 'string' && b.trim() !== '')
            : [];
          const text = body.text?.trim() || baloes.join('\n\n');
          if (!jidPedido || !text) {
            json(400, { error: 'jid e text (ou baloes) são obrigatórios' });
            return;
          }
          // Número de telefone vira o JID que o WhatsApp reconhece (o digitado pode
          // nem existir); o slug de DM acompanha, pra cair no mesmo histórico.
          const destino = await resolverJid(jidPedido);
          const jid = destino.jid;
          const slug =
            destino.corrigidoDe && slugPedido && /^dm-\d+$/.test(slugPedido)
              ? `dm-${jid.split('@')[0]}`
              : slugPedido;
          if (destino.corrigidoDe) {
            logger.info(
              { pedido: destino.corrigidoDe, jid },
              '🔎 JID de envio corrigido pelo WhatsApp.',
            );
          }
          const regime: Regime = metaDoCorpo(body) ? 'painel' : 'automacao';
          const citar = typeof body.citar === 'string' && body.citar ? body.citar : undefined;
          if (humano) {
            const substituido = fila?.listar().find((t) => t.jid === jid && t.enviados === 0)?.id;
            if (
              !passaAntiFlood({ jid, regime, texto: text, citar, slug, ignorarTicket: substituido })
            )
              return;
            if (!fila) {
              json(503, { error: 'fila de entregas indisponível' });
              return;
            }
            const reserva = randomUUID();
            antiFlood?.registrar({ jid, regime, citou: !!citar, ticket: reserva });
            const urgencia =
              body.urgencia === 'agora' || body.urgencia === 'calma' ? body.urgencia : 'normal';
            const { ticket, descartados, ...substituicao } = await fila
              .enfileirar({
                jid,
                slug,
                texto: text,
                origem: 'api',
                regimeAntiFlood: regime,
                urgencia,
                typos: typos === true,
                umBalao: umBalao === true,
                ...(baloes.length ? { baloes } : {}),
                ...(Array.isArray(mentions) && mentions.length ? { mentions } : {}),
                ...(typeof body.citar === 'string' && body.citar ? { citar: body.citar } : {}),
                ...(typeof body.decorrido_s === 'number' ? { decorrido_s: body.decorrido_s } : {}),
                ...(typeof body.latenciaMaxima_s === 'number'
                  ? { latenciaMaxima_s: body.latenciaMaxima_s }
                  : {}),
                ...(typeof body.tempoHumano_s === 'number' && body.tempoHumano_s >= 0
                  ? { tempoHumano_s: body.tempoHumano_s }
                  : {}),
              })
              .catch((err) => {
                antiFlood?.estornar(reserva);
                throw err;
              });
            antiFlood?.estornar(reserva);
            if (substituido) antiFlood?.estornar(substituido);
            antiFlood?.registrar({ jid, regime, citou: !!citar, ticket: ticket.id });
            if (body.aguardar === true) {
              // Formato v1: segura a conexão até terminar; cliente que some cancela o ticket.
              const ac = new AbortController();
              res.on('close', () => {
                if (!res.writableFinished) ac.abort(new Error('cliente desconectou'));
              });
              const fim = await fila.aguardar(ticket.id, ac.signal);
              const cancelado = fim.estado !== 'entregue';
              json(200, {
                ok: true,
                ticket: fim.id,
                baloes: fim.total,
                enviados: fim.enviados,
                cancelado,
                ...(fim.motivo ? { motivo: fim.motivo } : {}),
              });
              return;
            }
            json(202, {
              ok: true,
              ...resumoTicket(ticket),
              ...substituicao,
              ...(descartados.length ? { descartados } : {}),
              ...(destino.corrigidoDe ? { jid_corrigido_de: destino.corrigidoDe } : {}),
            });
            return;
          }
          const resultado = await enviarDireto(
            body,
            { jid, regime, texto: text, citar, slug },
            () =>
              gateway.sendText(
                jid,
                text,
                Array.isArray(mentions) ? mentions : undefined,
                metaDoCorpo(body),
                citar,
              ),
          );
          if (!resultado) return;
          logger.info({ jid }, '📤 Mensagem enviada via API de controle.');
          json(200, { ok: true, ...resultado });
        })
        .catch((err) =>
          json(
            statusDeErro(
              err,
              err instanceof RecusaEnvio || err instanceof NumeroInexistente ? 400 : 500,
            ),
            {
              error: err instanceof Error ? err.message : 'erro',
            },
          ),
        );
      return;
    }

    // Envios agendáveis/aprováveis (spec L6): o painel só cria/aprova/dispense;
    // quem envia é o Agendador do coletor pela fila humanizada.
    if (req.url?.startsWith('/jobs')) {
      if (!jobsDeps) {
        json(503, { error: 'jobs indisponível' });
        return;
      }
      const urlJobs = new URL(req.url, 'http://localhost');
      const partesJobs = urlJobs.pathname.split('/').filter(Boolean); // ['jobs', id?, acao?]
      if (req.method === 'GET' && partesJobs.length === 1) {
        const estado = urlJobs.searchParams.get('estado') as
          | 'aguardando_aprovacao'
          | 'agendada'
          | 'enviando'
          | 'enviada'
          | 'cancelada'
          | 'falha'
          | null;
        json(200, { ok: true, jobs: jobsDeps.store.listar(estado ?? undefined) });
        return;
      }
      if (req.method === 'POST' && partesJobs.length === 1) {
        readJson(req)
          .then(async (parsed) => {
            const b = (parsed ?? {}) as {
              tipo?: string;
              chave?: string;
              slug?: string;
              jid?: string;
              texto?: string;
              executarEm?: string;
              estado?: string;
              criadoPor?: string;
              payload?: Record<string, unknown>;
            };
            const tipos: TipoJob[] = [
              'ausencia',
              'followup-orcamento',
              'csat',
              'posvenda',
              'agendamento',
            ];
            if (
              !b.tipo ||
              !(tipos as string[]).includes(b.tipo) ||
              !b.jid ||
              !b.slug ||
              !b.texto?.trim()
            ) {
              json(400, { error: 'tipo, slug, jid e texto são obrigatórios' });
              return;
            }
            if (b.executarEm?.trim() && !Number.isFinite(Date.parse(b.executarEm))) {
              json(400, { error: 'executarEm inválido' });
              return;
            }
            // F1 (defesa em profundidade): job de OUTRA linha nunca nasce aqui —
            // sairia pelo número deste coletor. Chave composta define a linha;
            // slug puro só vale no processo padrão.
            const chaveEfetiva = b.chave?.trim() ? b.chave.trim() : b.slug;
            const padraoId = env.WAC_LINHA_PADRAO_ID?.trim()
              ? env.WAC_LINHA_PADRAO_ID.trim()
              : 'principal';
            const idxSep = chaveEfetiva.indexOf('--');
            const linhaDaChave = idxSep > 0 ? chaveEfetiva.slice(0, idxSep) : env.WAC_LINHA_ID;
            const linhaEfetiva = linhaDaChave === padraoId ? padraoId : linhaDaChave;
            const linhaDeclarada = (b as { linha?: unknown }).linha;
            if (
              linhaEfetiva !== env.WAC_LINHA_ID ||
              (typeof linhaDeclarada === 'string' &&
                linhaDeclarada.trim() &&
                linhaDeclarada.trim() !== env.WAC_LINHA_ID)
            ) {
              json(409, {
                error: `job é da linha "${linhaEfetiva}", mas este coletor é "${env.WAC_LINHA_ID}" — crie o job no coletor da linha certa`,
              });
              return;
            }
            const estado =
              b.estado === 'agendada' || b.estado === 'aguardando_aprovacao'
                ? b.estado
                : 'aguardando_aprovacao';
            const job = await jobsDeps.store.criar({
              tipo: b.tipo as TipoJob,
              chave: b.chave?.trim() ? b.chave : b.slug,
              slug: b.slug,
              jid: b.jid,
              texto: b.texto.trim(),
              executarEm: b.executarEm?.trim() ? b.executarEm : new Date().toISOString(),
              estado,
              criadoPor: b.criadoPor?.trim() ? b.criadoPor : 'painel',
              payload: b.payload,
            });
            json(200, { ok: true, job });
          })
          .catch((err) =>
            json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
          );
        return;
      }
      const idJob = partesJobs[1] ? decodificar(partesJobs[1] as string) : null;
      if (req.method === 'POST' && partesJobs.length === 3 && idJob) {
        const pendente = (async () => {
          if (partesJobs[2] === 'aprovar') {
            const corpo = (await readJson(req).catch(() => ({}))) as { executarEm?: unknown };
            const executarEm = typeof corpo?.executarEm === 'string' ? corpo.executarEm : undefined;
            if (executarEm?.trim() && !Number.isFinite(Date.parse(executarEm))) {
              json(400, { error: 'executarEm inválido' });
              return;
            }
            const job = await jobsDeps.store.aprovar(idJob, executarEm);
            if (!job) return json(404, { error: 'job não encontrado ou já decidido' });
            json(200, { ok: true, job });
            return;
          }
          if (partesJobs[2] === 'dispensar') {
            const job = await jobsDeps.store.dispensar(idJob);
            if (!job) return json(404, { error: 'job não encontrado ou já decidido' });
            await Promise.resolve(jobsDeps.aoDispensar?.(job)).catch(() => {});
            json(200, { ok: true, job });
            return;
          }
          json(404, { error: 'rota de job inválida' });
        })();
        void pendente.catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
        return;
      }
      json(404, { error: 'rota de jobs inválida' });
      return;
    }

    // Estado das entregas humanizadas: todas as vivas, a de um chat ou um ticket.
    if (req.method === 'GET' && req.url?.startsWith('/entregas')) {
      if (!fila) {
        json(503, { error: 'fila de entregas indisponível' });
        return;
      }
      const url = new URL(req.url, 'http://localhost');
      const partes = url.pathname.split('/').filter(Boolean);
      if (partes.length === 2) {
        const ticket = decodificar(partes[1] as string);
        if (ticket === null) {
          json(400, { error: 'ticket inválido' });
          return;
        }
        const t = fila.status({ ticket });
        if (!t) json(404, { error: 'ticket não encontrado' });
        else json(200, { ok: true, entrega: resumoTicket(t) });
        return;
      }
      const jid = url.searchParams.get('jid');
      if (jid) {
        const t = fila.status({ jid });
        json(200, { ok: true, entrega: t ? resumoTicket(t) : null });
        return;
      }
      json(200, { ok: true, entregas: fila.listar().map(resumoTicket) });
      return;
    }

    // Cancela a entrega humanizada agendada ou em andamento (o que já saiu fica).
    if (req.method === 'POST' && req.url === '/cancelar-envio') {
      readJson(req)
        .then((parsed) => {
          const { jid, ticket } = (parsed ?? {}) as {
            jid?: string;
            ticket?: string;
          };
          if (!jid && !ticket) {
            json(400, { error: 'jid ou ticket é obrigatório' });
            return;
          }
          if (!fila) {
            json(503, { error: 'fila de entregas indisponível' });
            return;
          }
          const t = fila.cancelar({ jid, ticket });
          if (!t) {
            json(200, { ok: true, cancelado: false });
            return;
          }
          if (t.enviados === 0) antiFlood?.estornar(t.id);
          logger.warn(
            { jid: t.jid, ticket: t.id },
            '📵 Cancelamento de envio pedido pelo operador.',
          );
          json(200, {
            ok: true,
            cancelado: true,
            ticket: t.id,
            enviados: t.enviados,
          });
        })
        .catch((err) =>
          json(statusDeErro(err, 400), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    // Anti-flood: lista os chats bloqueados e libera (pela IA, painel ou script).
    if (req.method === 'GET' && req.url === '/anti-flood') {
      json(200, { ok: true, bloqueados: antiFlood?.bloqueados() ?? [] });
      return;
    }
    if (req.method === 'POST' && req.url === '/anti-flood/liberar') {
      readJson(req)
        .then((parsed) => {
          const { alvo } = (parsed ?? {}) as { alvo?: string };
          if (!alvo?.trim()) {
            json(400, { error: 'alvo é obrigatório (jid, slug, número ou "todos")' });
            return;
          }
          if (!antiFlood) {
            json(503, { error: 'anti-flood indisponível' });
            return;
          }
          const liberados = antiFlood.liberar(alvo);
          if (liberados.length) logger.info({ liberados }, '🚦 Anti-flood liberado pela API.');
          json(200, { ok: true, liberados, bloqueados: antiFlood.bloqueados() });
        })
        .catch((err) =>
          json(statusDeErro(err, 400), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/send-media') {
      readJson(req)
        .then(async (parsed) => {
          const result = parseOutboundMedia((parsed ?? {}) as SendMediaBody, allowed);
          if ('error' in result) {
            json(400, { error: result.error });
            return;
          }
          const { media } = result;
          const bodyMedia = parsed as SendMediaBody;
          const destino = await resolverJid(bodyMedia.jid as string);
          const regimeMidia: Regime = metaDoCorpo(bodyMedia) ? 'painel' : 'automacao';
          const resultadoMedia = await enviarDireto(
            bodyMedia,
            {
              jid: destino.jid,
              regime: regimeMidia,
              texto: bodyMedia.caption,
              citar: bodyMedia.quotedId,
            },
            () =>
              gateway.sendMedia(
                destino.jid,
                media,
                metaDoCorpo(bodyMedia),
                typeof bodyMedia.quotedId === 'string' && bodyMedia.quotedId
                  ? bodyMedia.quotedId
                  : undefined,
              ),
          );
          if (!resultadoMedia) return;
          logger.info({ kind: media.kind }, '📎 Mídia enviada via API de controle.');
          json(200, {
            ok: true,
            ...resultadoMedia,
            ...(destino.corrigidoDe ? { jid_corrigido_de: destino.corrigidoDe } : {}),
          });
        })
        .catch((err) =>
          json(statusDeErro(err, err instanceof NumeroInexistente ? 400 : 500), {
            error: err instanceof Error ? err.message : 'erro',
          }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/react') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, msgId, participant, fromMe, emoji } = (parsed ?? {}) as ReactBody;
          if (!jid || !msgId || typeof emoji !== 'string') {
            json(400, { error: 'jid, msgId e emoji são obrigatórios' });
            return;
          }
          await gateway.sendReaction(jid, { id: msgId, participant, fromMe }, emoji);
          logger.info({ jid, emoji }, '👍 Reação enviada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/edit') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, msgId, text } = (parsed ?? {}) as EditBody;
          if (!jid || !msgId || !text?.trim()) {
            json(400, { error: 'jid, msgId e text são obrigatórios' });
            return;
          }
          await gateway.editText(jid, msgId, text.trim());
          logger.info({ jid, msgId }, '✏️  Mensagem editada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'DELETE' && req.url === '/message') {
      readJson(req)
        .then(async (parsed) => {
          const { jid, msgId, participant, fromMe } = (parsed ?? {}) as DeleteBody;
          if (!jid || !msgId) {
            json(400, { error: 'jid e msgId são obrigatórios' });
            return;
          }
          await gateway.deleteMessage(jid, { id: msgId, participant, fromMe });
          logger.info({ jid, msgId }, '🗑️  Mensagem apagada para todos via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/name') {
      readJson(req)
        .then(async (parsed) => {
          const { name } = (parsed ?? {}) as ProfileNameBody;
          if (!name || !name.trim()) {
            json(400, { error: 'name é obrigatório' });
            return;
          }
          await gateway.updateProfileName(name.trim());
          logger.info('👤 Nome do perfil atualizado via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/status') {
      readJson(req)
        .then(async (parsed) => {
          const { status } = (parsed ?? {}) as ProfileStatusBody;
          if (typeof status !== 'string' || !status.trim()) {
            json(400, { error: 'status é obrigatório' });
            return;
          }
          await gateway.updateProfileStatus(status.trim());
          logger.info('💬 Recado do perfil atualizado via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    if (req.method === 'POST' && req.url === '/profile/picture') {
      readJson(req)
        .then(async (parsed) => {
          const { path } = (parsed ?? {}) as ProfilePictureBody;
          if (!path) {
            json(400, { error: 'path é obrigatório' });
            return;
          }
          if (!isWithin(path, allowed)) {
            json(400, { error: 'path fora do diretório permitido' });
            return;
          }
          if (!existsSync(path)) {
            json(400, { error: `arquivo não encontrado: ${path}` });
            return;
          }
          await gateway.updateProfilePicture(path);
          logger.info('🖼️  Foto do perfil atualizada via API de controle.');
          json(200, { ok: true });
        })
        .catch((err) =>
          json(statusDeErro(err, 500), { error: err instanceof Error ? err.message : 'erro' }),
        );
      return;
    }

    json(404, { error: 'rota não encontrada' });
  };

  // Erro síncrono num handler não pode derrubar o processo (e a conexão do
  // WhatsApp junto): vira 500 só para aquela requisição.
  const server = createServer((req, res) => {
    try {
      atender(req, res);
    } catch (err) {
      logger.error({ err, url: req.url }, 'Erro na API de controle.');
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'erro interno' }));
      }
    }
  });

  server.listen(port, '127.0.0.1', () => {
    logger.info({ port }, '🎛️  API de controle (envio) ouvindo em 127.0.0.1.');
  });
  return server;
}
