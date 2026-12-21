import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppGateway } from '../core/ports.js';
import { startControlServer } from './server.js';

const servers: import('node:http').Server[] = [];

function gatewayMock() {
  let resetCalls = 0;
  let pairCalls = 0;
  let profileCalls = 0;
  const gw = {
    async checkNumber(n: string) {
      return { exists: true, jid: `${n}@s.whatsapp.net` };
    },
    async resetSession() {
      resetCalls += 1;
    },
    async requestPairingCode() {
      pairCalls += 1;
      return 'CODE1234';
    },
    async updateProfileStatus() {
      profileCalls += 1;
    },
  } as unknown as WhatsAppGateway;
  return { gw, calls: () => ({ resetCalls, pairCalls, profileCalls }) };
}

async function subir(gw: WhatsAppGateway): Promise<string> {
  const server = startControlServer(gw, 0, []);
  servers.push(server);
  await new Promise<void>((r) => server.once('listening', () => r()));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const s of servers.splice(0)) await new Promise<void>((r) => s.close(() => r()));
});

describe('control: rotas mutantes exigem token quando CONTROL_TOKEN está definido', () => {
  it('sem token → 401 em /reset-session, /pair-code e /profile/status', async () => {
    vi.stubEnv('CONTROL_TOKEN', 'segredo-teste');
    const { gw, calls } = gatewayMock();
    const base = await subir(gw);

    for (const [rota, body] of [
      ['/reset-session', {}],
      ['/pair-code', { number: '5511999999999' }],
      ['/profile/status', { status: 'ocupado' }],
    ] as const) {
      const res = await fetch(`${base}${rota}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: 'não autorizado' });
    }
    expect(calls()).toEqual({ resetCalls: 0, pairCalls: 0, profileCalls: 0 });
  });

  it('com token → 200 e delega ao gateway', async () => {
    vi.stubEnv('CONTROL_TOKEN', 'segredo-teste');
    const { gw, calls } = gatewayMock();
    const base = await subir(gw);
    const auth = { 'content-type': 'application/json', authorization: 'Bearer segredo-teste' };

    const r1 = await fetch(`${base}/reset-session`, { method: 'POST', headers: auth, body: '{}' });
    expect(r1.status).toBe(200);
    const r2 = await fetch(`${base}/pair-code`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ number: '5511999999999' }),
    });
    expect(r2.status).toBe(200);
    const r3 = await fetch(`${base}/profile/status`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ status: 'ocupado' }),
    });
    expect(r3.status).toBe(200);
    expect(calls()).toEqual({ resetCalls: 1, pairCalls: 1, profileCalls: 1 });
  });

  it('token errado → 401', async () => {
    vi.stubEnv('CONTROL_TOKEN', 'segredo-teste');
    const { gw } = gatewayMock();
    const base = await subir(gw);
    const res = await fetch(`${base}/reset-session`, {
      method: 'POST',
      headers: { authorization: 'Bearer errado' },
    });
    expect(res.status).toBe(401);
  });
});
