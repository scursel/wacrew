import { afterEach, describe, expect, it, vi } from 'vitest';

async function portaCarregada(vars: Record<string, string | undefined>): Promise<number> {
  for (const [nome, valor] of Object.entries(vars)) {
    if (valor === undefined) vi.stubEnv(nome, undefined as unknown as string);
    else vi.stubEnv(nome, valor);
  }
  vi.resetModules();
  const { env } = await import('./env');
  return env.CONTROL_PORT;
}

describe('porta da API de controle', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('usa o padrão 4310 quando nenhuma das variáveis existe', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: undefined, CONTROL_PORT: undefined })).toBe(
      4310,
    );
  });

  it('lê WAC_CONTROL_PORT sozinha', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '4311', CONTROL_PORT: undefined })).toBe(4311);
  });

  it('aceita CONTROL_PORT como fallback de compatibilidade', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: undefined, CONTROL_PORT: '4312' })).toBe(4312);
  });

  it('WAC_CONTROL_PORT tem precedência sobre CONTROL_PORT', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '4311', CONTROL_PORT: '4312' })).toBe(4311);
  });

  it('valor vazio não derruba o boot e cai no fallback', async () => {
    expect(await portaCarregada({ WAC_CONTROL_PORT: '', CONTROL_PORT: undefined })).toBe(4310);
    expect(await portaCarregada({ WAC_CONTROL_PORT: '', CONTROL_PORT: '4312' })).toBe(4312);
  });
});
