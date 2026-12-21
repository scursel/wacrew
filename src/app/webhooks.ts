import { createHmac } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { postPublicUrl } from '../control/safe-url.js';

const MAX_CONCORRENCIA = 8;
let ativos = 0;
const fila: Array<() => void> = [];
async function limitar<T>(fn: () => Promise<T>): Promise<T> {
  if (ativos >= MAX_CONCORRENCIA) await new Promise<void>((resolve) => fila.push(resolve));
  else ativos++;
  try {
    return await fn();
  } finally {
    const proximo = fila.shift();
    if (proximo) proximo();
    else ativos--;
  }
}

interface WebhookConfigMinimal {
  id: string;
  url: string;
  secret: string;
  eventos: string[];
  ativo: boolean;
}

const cachePorDir = new Map<string, { chave: string; lista: WebhookConfigMinimal[] }>();

async function lerHooksCacheado(dataDir: string): Promise<WebhookConfigMinimal[]> {
  // Multi-linha: `WAC_WEBHOOKS_FILE` (arquivo global do painel) tem precedência.
  const arquivo = process.env.WAC_WEBHOOKS_FILE?.trim() || join(dataDir, '.webhooks.json');
  let chave: string;
  try {
    const s = await stat(arquivo);
    chave = `${s.mtimeMs}:${s.size}:${s.ino}`;
  } catch {
    cachePorDir.delete(arquivo);
    return [];
  }
  const hit = cachePorDir.get(arquivo);
  if (hit && hit.chave === chave) return hit.lista;
  try {
    const raw = JSON.parse(await readFile(arquivo, 'utf8')) as unknown;
    const lista = Array.isArray(raw) ? (raw as WebhookConfigMinimal[]) : [];
    cachePorDir.set(arquivo, { chave, lista });
    return lista;
  } catch {
    return [];
  }
}

export async function dispararWebhookCollector(
  dataDir: string,
  evento: 'message.received' | 'message.sent',
  dados: Record<string, unknown>,
): Promise<void> {
  const todos = await lerHooksCacheado(dataDir);
  const hooks = todos.filter(
    (w) =>
      w?.ativo &&
      typeof w.url === 'string' &&
      Array.isArray(w.eventos) &&
      w.eventos.includes(evento),
  );
  if (hooks.length === 0) return;

  const payload = JSON.stringify({ evento, timestamp: new Date().toISOString(), dados });
  await Promise.all(
    hooks.map((wh) =>
      limitar(async () => {
        const sig = `sha256=${createHmac('sha256', wh.secret || '')
          .update(payload)
          .digest('hex')}`;
        for (let tentativa = 0; tentativa < 2; tentativa++) {
          try {
            const status = await postPublicUrl(
              wh.url,
              payload,
              {
                'Content-Type': 'application/json',
                'X-Wacrew-Event': evento,
                'X-Wacrew-Signature-256': sig,
              },
              5000,
            );
            if (status < 500) break;
          } catch {
            /* ignora erro de entrega */
          }
        }
      }),
    ),
  );
}
