import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';
import { validarUrlExterna } from './webhooks';

export interface PushSubscriptionRecord {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  usuario: string;
  userAgent?: string;
  criadoEm: string;
}

const arquivoPush = (dataDir = DATA_DIR) => join(dataDir, '.push-subscriptions.json');

export function vapidPublicKey(dataDir = DATA_DIR): string {
  const envKey = (process.env.VAPID_PUBLIC_KEY ?? '').trim();
  if (envKey) return envKey;
  try {
    const raw = JSON.parse(readFileSync(join(dataDir, '.vapid-keys.json'), 'utf8')) as { publicKey?: unknown };
    return typeof raw.publicKey === 'string' ? raw.publicKey.trim() : '';
  } catch {
    return '';
  }
}

export async function lerSubscriptions(dataDir = DATA_DIR): Promise<PushSubscriptionRecord[]> {
  try {
    const parsed = JSON.parse(await readFile(arquivoPush(dataDir), 'utf8')) as unknown;
    return Array.isArray(parsed) ? (parsed as PushSubscriptionRecord[]) : [];
  } catch {
    return [];
  }
}

export async function salvarSubscription(
  input: Omit<PushSubscriptionRecord, 'criadoEm'> & { criadoEm?: string },
  dataDir = DATA_DIR,
): Promise<PushSubscriptionRecord> {
  const rawEndpoint = input.endpoint.trim();
  if (!rawEndpoint || !input.keys?.p256dh || !input.keys?.auth) {
    throw new Error('subscription inválida');
  }
  const endpoint = validarUrlExterna(rawEndpoint, { apenasHttps: true });
  const usuario = input.usuario.trim() || 'operador';
  let registro!: PushSubscriptionRecord;
  await alterarJsonAtomico<PushSubscriptionRecord[]>(arquivoPush(dataDir), [], (lista) => {
    if (!Array.isArray(lista)) throw new Error('subscriptions inválidas');
    const existente = lista.find((s) => s.endpoint === endpoint);
    registro = {
      endpoint,
      keys: {
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
      },
      usuario,
      ...(input.userAgent ? { userAgent: input.userAgent } : {}),
      criadoEm: existente?.criadoEm ?? input.criadoEm ?? new Date().toISOString(),
    };
    return existente ? lista.map((s) => (s.endpoint === endpoint ? registro : s)) : [...lista, registro];
  });
  return registro;
}

export async function removerSubscription(
  endpoint: string,
  dataDir = DATA_DIR,
  usuario?: string,
): Promise<boolean> {
  let removeu = false;
  await alterarJsonAtomico<PushSubscriptionRecord[]>(arquivoPush(dataDir), [], (lista) => {
    if (!Array.isArray(lista)) throw new Error('subscriptions inválidas');
    const next = lista.filter((s) => !(s.endpoint === endpoint && (usuario === undefined || s.usuario === usuario)));
    removeu = next.length < lista.length;
    return next;
  });
  return removeu;
}
