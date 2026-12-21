import { createHmac } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const postPublicUrl = vi.hoisted(() => vi.fn());

vi.mock('../control/safe-url.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../control/safe-url.js')>()),
  postPublicUrl,
}));

import { dispararWebhookCollector } from './webhooks.js';

function hook(over: Record<string, unknown> = {}) {
  return {
    id: 'wh-1',
    nome: 'n8n',
    url: 'https://hooks.exemplo.com/wac',
    secret: 's3gr3d0',
    eventos: ['message.received'],
    ativo: true,
    criadoEm: '2026-12-01T00:00:00Z',
    ...over,
  };
}

describe('dispararWebhookCollector — WAC_WEBHOOKS_FILE (multi-linha)', () => {
  let raiz = '';
  let painel = '';
  let linhaOficina = '';

  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'wac-wh-collector-'));
    painel = join(raiz, 'data');
    linhaOficina = join(painel, 'linhas', 'oficina');
    await mkdir(linhaOficina, { recursive: true });
    postPublicUrl.mockReset().mockResolvedValue(200);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(raiz, { recursive: true, force: true });
  });

  it('linha secundária entrega usando o arquivo do painel apontado por WAC_WEBHOOKS_FILE', async () => {
    const arquivoPainel = join(painel, '.webhooks.json');
    await writeFile(arquivoPainel, JSON.stringify([hook()]));
    vi.stubEnv('WAC_WEBHOOKS_FILE', arquivoPainel);

    await dispararWebhookCollector(linhaOficina, 'message.received', {
      slug: 'oficina--dm-1',
      text: 'oi',
    });

    expect(postPublicUrl).toHaveBeenCalledTimes(1);
    const [url, body, headers, timeout] = postPublicUrl.mock.calls[0]!;
    expect(url).toBe('https://hooks.exemplo.com/wac');
    expect(timeout).toBe(5000);
    const esperado = `sha256=${createHmac('sha256', 's3gr3d0')
      .update(body as string)
      .digest('hex')}`;
    expect((headers as Record<string, string>)['X-Wacrew-Signature-256']).toBe(esperado);
    expect((headers as Record<string, string>)['X-Wacrew-Event']).toBe('message.received');
    const payload = JSON.parse(body as string) as { evento: string; dados: { slug: string } };
    expect(payload.evento).toBe('message.received');
    expect(payload.dados.slug).toBe('oficina--dm-1');
  });

  it('sem WAC_WEBHOOKS_FILE continua lendo .webhooks.json do DATA_DIR da linha', async () => {
    await writeFile(join(linhaOficina, '.webhooks.json'), JSON.stringify([hook()]));

    await dispararWebhookCollector(linhaOficina, 'message.received', { slug: 'oficina--dm-2' });

    expect(postPublicUrl).toHaveBeenCalledTimes(1);
  });

  it('evento fora da lista do webhook não dispara', async () => {
    const arquivoPainel = join(painel, '.webhooks.json');
    await writeFile(arquivoPainel, JSON.stringify([hook({ eventos: ['message.sent'] })]));
    vi.stubEnv('WAC_WEBHOOKS_FILE', arquivoPainel);

    await dispararWebhookCollector(linhaOficina, 'message.received', { slug: 'oficina--dm-3' });

    expect(postPublicUrl).not.toHaveBeenCalled();
  });
});
