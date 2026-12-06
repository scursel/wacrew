import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import makeWASocket, { DEFAULT_CONNECTION_CONFIG } from 'baileys';
import { afterEach, expect, it, vi } from 'vitest';
import { BaileysGateway } from './gateway.js';

vi.mock('baileys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('baileys')>()),
  default: vi.fn(() => ({ ev: { on: vi.fn() } })),
}));

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  { texto: '{"client_revision":12345}', versao: [2, 3000, 12345] },
  { texto: 'sem revisão publicada', versao: DEFAULT_CONNECTION_CONFIG.version },
  { texto: null, versao: DEFAULT_CONNECTION_CONFIG.version },
])('conecta com a versão $versao', async ({ texto, versao }) => {
  const fetch = vi.fn();
  if (texto === null) fetch.mockRejectedValue(new Error('indisponível'));
  else fetch.mockResolvedValue(new Response(texto));
  vi.stubGlobal('fetch', fetch);

  const dir = await mkdtemp(join(tmpdir(), 'wac-gw-versao-'));
  try {
    await new BaileysGateway(join(dir, 'auth'), dir).start();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith(
      'https://web.whatsapp.com/sw.js',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(makeWASocket).toHaveBeenCalledWith(expect.objectContaining({ version: versao }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
