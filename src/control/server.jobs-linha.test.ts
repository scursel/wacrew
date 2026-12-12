import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { JobsStore } from '../app/jobs.js';
import { startControlServer } from './server.js';

/**
 * F1 (defesa em profundidade): este processo é a linha padrão
 * (`WAC_LINHA_ID` ausente → `principal`); job com chave de outra linha é
 * recusado com 409 em vez de nascer aqui e sair pelo número errado.
 */
describe('POST /jobs — guarda de linha', () => {
  let dir: string;
  let base: string;
  let server: import('node:http').Server;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-jobs-linha-'));
    const store = new JobsStore(dir);
    await store.carregar();
    server = startControlServer({} as never, 0, [dir], undefined, undefined, undefined, undefined, {
      store,
    });
    await new Promise<void>((r) => server.once('listening', () => r()));
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  });

  const criar = (corpo: Record<string, unknown>) =>
    fetch(`${base}/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(corpo),
    });

  it('chave da Oficina num coletor padrão → 409 legível', async () => {
    const res = await criar({
      tipo: 'followup-orcamento',
      chave: 'oficina--dm-5511',
      slug: 'dm-5511',
      jid: '5511@s.whatsapp.net',
      texto: 'follow-up',
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toMatch(/oficina/);
  });

  it('slug puro na padrão continua criando (1 linha byte-idêntica)', async () => {
    const res = await criar({
      tipo: 'followup-orcamento',
      slug: 'dm-5511',
      jid: '5511@s.whatsapp.net',
      texto: 'follow-up',
    });
    expect(res.status).toBe(200);
  });

  it('linha declarada divergente → 409', async () => {
    const res = await criar({
      tipo: 'csat',
      chave: 'dm-5511',
      slug: 'dm-5511',
      linha: 'oficina',
      jid: '5511@s.whatsapp.net',
      texto: 'avalie',
    });
    expect(res.status).toBe(409);
  });
});
