import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppGateway } from '../core/ports.js';
import { startControlServer } from './server.js';

const servers: import('node:http').Server[] = [];

beforeEach(() => {
  vi.stubEnv('CONTROL_TOKEN', 'tok-json');
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

async function subir(): Promise<string> {
  const server = startControlServer({} as WhatsAppGateway, 0, []);
  servers.push(server);
  await new Promise<void>((r) => server.once('listening', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

describe('control: corpo JSON inválido', () => {
  it('POST /send com JSON malformado responde 400, não 500', async () => {
    const base = await subir();
    const res = await fetch(`${base}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: '{nope',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'JSON inválido' });
  });
});

describe('control: corpo JSON inválido ou grande demais', () => {
  it('POST /react com JSON malformado responde 400, não 500', async () => {
    const base = await subir();
    const res = await fetch(`${base}/react`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: '{nope',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'JSON inválido' });
  });

  it('POST /pair-code com JSON malformado responde 400, não 500', async () => {
    const base = await subir();
    const res = await fetch(`${base}/pair-code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: '{nope',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'JSON inválido' });
  });

  it('DELETE /message com JSON malformado responde 400, não 500', async () => {
    const base = await subir();
    const res = await fetch(`${base}/message`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: '{nope',
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'JSON inválido' });
  });

  it('POST /pair-code com corpo acima de 1 MB responde 413', async () => {
    const base = await subir();
    const res = await fetch(`${base}/pair-code`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: JSON.stringify({ number: '9'.repeat(1_100_000) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'payload muito grande' });
  });

  it('POST /send com corpo acima de 1 MB responde 413', async () => {
    const base = await subir();
    const res = await fetch(`${base}/send`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok-json' },
      body: JSON.stringify({ text: 'x'.repeat(1_100_000) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: 'payload muito grande' });
  });
});
