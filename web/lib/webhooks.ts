import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';

export type EventoWebhook =
  | 'message.received'
  | 'message.sent'
  | 'conversation.resolved'
  | 'conversation.assigned'
  | 'csat.submitted';

export interface WebhookConfig {
  id: string;
  nome: string;
  url: string;
  secret: string;
  eventos: EventoWebhook[];
  ativo: boolean;
  criadoEm: string;
}

const arquivoWebhooks = (dataDir = DATA_DIR) =>
  process.env.WAC_WEBHOOKS_FILE?.trim() || join(dataDir, '.webhooks.json');

export function assinarPayloadWebhook(payload: string, secret: string): string {
  return `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;
}

function ipv4Privado(ip: string): boolean {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return false;
  const [a, b, c, d] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a >= 224) return true;
  return false;
}

function ipv6Privado(host: string): boolean {
  if (!host.includes(':')) return false;
  const ip = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (ip === '::' || ip === '::1' || ip === '0:0:0:0:0:0:0:0' || ip === '0:0:0:0:0:0:0:1') return true;
  if (ip.startsWith('fc') || ip.startsWith('fd') || ip.startsWith('ff')) return true;
  if (/^fe[89ab][0-9a-f]:/.test(ip) || ip.startsWith('fe80')) return true;
  const v4Dotted = ip.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4Dotted) return ipv4Privado(v4Dotted[1]!);
  const v4Hex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (v4Hex) {
    const hi = parseInt(v4Hex[1]!, 16);
    const lo = parseInt(v4Hex[2]!, 16);
    return ipv4Privado(`${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`);
  }
  return false;
}

export function validarUrlExterna(raw: string, opts?: { apenasHttps?: boolean }): string {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('URL inválida');
  }
  if (opts?.apenasHttps) {
    if (u.protocol !== 'https:') throw new Error('URL deve usar https://');
  } else if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('URL deve usar http:// ou https://');
  }
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    ipv4Privado(host) ||
    ipv6Privado(host)
  ) {
    throw new Error('Endereço interno ou reservado não permitido');
  }
  return u.toString();
}

export function validarUrlWebhook(raw: string): string {
  return validarUrlExterna(raw);
}

export async function lerWebhooks(dataDir = DATA_DIR): Promise<WebhookConfig[]> {
  try {
    const parsed = JSON.parse(await readFile(arquivoWebhooks(dataDir), 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as WebhookConfig[]) : [];
  } catch {
    return [];
  }
}

export async function salvarWebhook(
  input: Omit<WebhookConfig, 'id' | 'criadoEm' | 'secret'> & { id?: string; secret?: string; criadoEm?: string },
  dataDir = DATA_DIR,
): Promise<WebhookConfig> {
  const nome = input.nome.trim();
  if (!nome) throw new Error('nome obrigatório');
  const url = validarUrlWebhook(input.url);
  let criado!: WebhookConfig;
  await alterarJsonAtomico<WebhookConfig[]>(
    arquivoWebhooks(dataDir),
    [],
    (lista) => {
      if (!Array.isArray(lista)) throw new Error('webhooks inválidos');
      const id = input.id?.trim() || `wh-${randomUUID().slice(0, 8)}`;
      const existente = lista.find((w) => w.id === id);
      criado = {
        id,
        nome,
        url,
        secret: input.secret?.trim() || existente?.secret || randomUUID().replace(/-/g, ''),
        eventos: input.eventos,
        ativo: input.ativo !== false,
        criadoEm: existente?.criadoEm ?? input.criadoEm ?? new Date().toISOString(),
      };
      return existente ? lista.map((w) => (w.id === id ? criado : w)) : [...lista, criado];
    },
    { mode: 0o600 },
  );
  return criado;
}

export async function removerWebhook(id: string, dataDir = DATA_DIR): Promise<boolean> {
  let removeu = false;
  await alterarJsonAtomico<WebhookConfig[]>(
    arquivoWebhooks(dataDir),
    [],
    (lista) => {
      if (!Array.isArray(lista)) throw new Error('webhooks inválidos');
      const next = lista.filter((w) => w.id !== id);
      removeu = next.length < lista.length;
      return next;
    },
    { mode: 0o600 },
  );
  return removeu;
}

async function enviarComRetry(wh: WebhookConfig, payload: string, evento: string): Promise<boolean> {
  const sig = assinarPayloadWebhook(payload, wh.secret);
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const res = await fetch(wh.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Wacrew-Event': evento,
          'X-Wacrew-Signature-256': sig,
        },
        body: payload,
        redirect: 'manual',
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) return true;
      if (res.status < 500) return false;
    } catch {
      /* tenta novamente se houver segunda tentativa */
    }
  }
  return false;
}

export async function dispararWebhook(
  evento: EventoWebhook,
  dados: Record<string, unknown>,
  dataDir = DATA_DIR,
): Promise<{ enviados: number; ok: number }> {
  const hooks = (await lerWebhooks(dataDir)).filter((w) => w.ativo && w.eventos.includes(evento));
  if (hooks.length === 0) return { enviados: 0, ok: 0 };
  const body = JSON.stringify({ evento, timestamp: new Date().toISOString(), dados });
  const results = await Promise.all(hooks.map((w) => enviarComRetry(w, body, evento)));
  return { enviados: hooks.length, ok: results.filter(Boolean).length };
}

export async function testarWebhook(id: string, dataDir = DATA_DIR): Promise<boolean> {
  const wh = (await lerWebhooks(dataDir)).find((w) => w.id === id);
  if (!wh) throw new Error('Webhook não encontrado');
  const body = JSON.stringify({
    evento: 'webhook.test',
    timestamp: new Date().toISOString(),
    dados: { webhookId: wh.id, nome: wh.nome },
  });
  return enviarComRetry(wh, body, 'webhook.test');
}
