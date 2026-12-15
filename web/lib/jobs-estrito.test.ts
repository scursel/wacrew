import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./paths', () => ({
  controlUrlDaLinha: vi.fn((id: string) => `http://127.0.0.1:4310/${id}`),
  registroDeLinhas: vi.fn(() => ({
    versao: 1,
    linhas: [
      {
        id: 'principal',
        rotulo: 'Principal',
        cor: 'accent',
        ultimos4: '',
        controlPort: 4310,
        dataDir: '.',
        authDir: '../auth',
        groupsConfig: '../groups.config.json',
        padrao: true,
        ativa: true,
      },
    ],
  })),
}));

import { listarJobsDaLinhaEstrito } from './jobs';

describe('listarJobsDaLinhaEstrito — contrato real', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('propaga falha de rede (offline)', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('fetch failed'));
    await expect(listarJobsDaLinhaEstrito('principal')).rejects.toThrow(/fetch failed/);
  });

  it('rejeita corpo sem array jobs (malformado)', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(listarJobsDaLinhaEstrito('principal')).rejects.toThrow(/inválida/);
  });

  it('rejeita jobs não-array', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ jobs: { id: 'x' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(listarJobsDaLinhaEstrito('principal')).rejects.toThrow(/inválida/);
  });

  it('lista vazia válida retorna []', async () => {
    vi.mocked(fetch).mockResolvedValue(
      new Response(JSON.stringify({ jobs: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    await expect(listarJobsDaLinhaEstrito('principal')).resolves.toEqual([]);
  });
});
