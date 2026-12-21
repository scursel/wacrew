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

describe('env multi-linha (fatia 4)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  async function envCarregado(vars: Record<string, string | undefined>) {
    for (const [nome, valor] of Object.entries(vars)) {
      if (valor === undefined) vi.stubEnv(nome, undefined as unknown as string);
      else vi.stubEnv(nome, valor);
    }
    vi.resetModules();
    return (await import('./env')).env;
  }

  it('sem as env novas: linha principal e lista vazia (comportamento de hoje)', async () => {
    const e = await envCarregado({
      WAC_LINHA_ID: undefined,
      CONTROL_ALLOWED_DIRS: undefined,
      WAC_TRIAGE_FILE: undefined,
      WAC_TEAM_FILE: undefined,
      WAC_PUSH_SUBS_FILE: undefined,
      WAC_VAPID_FILE: undefined,
      WAC_WEBHOOKS_FILE: undefined,
    });
    expect(e.WAC_LINHA_ID).toBe('principal');
    expect(e.CONTROL_ALLOWED_DIRS).toEqual([]);
    expect(e.WAC_TRIAGE_FILE).toBeUndefined();
    expect(e.WAC_TEAM_FILE).toBeUndefined();
    expect(e.WAC_PUSH_SUBS_FILE).toBeUndefined();
    expect(e.WAC_VAPID_FILE).toBeUndefined();
    expect(e.WAC_WEBHOOKS_FILE).toBeUndefined();
  });

  it('lê linha, arquivos globais e pastas extras separadas por : ou ;', async () => {
    const e = await envCarregado({
      WAC_LINHA_ID: 'oficina',
      CONTROL_ALLOWED_DIRS: '/data/data:/mnt/painel; /tmp/extra ',
      WAC_TRIAGE_FILE: '/data/data/.triage.json',
      WAC_TEAM_FILE: '/data/data/.team.json',
      WAC_PUSH_SUBS_FILE: '/data/data/.push-subscriptions.json',
      WAC_VAPID_FILE: '/data/data/.vapid-keys.json',
      WAC_WEBHOOKS_FILE: '/data/data/.webhooks.json',
    });
    expect(e.WAC_LINHA_ID).toBe('oficina');
    expect(e.CONTROL_ALLOWED_DIRS).toEqual(['/data/data', '/mnt/painel', '/tmp/extra']);
    expect(e.WAC_TRIAGE_FILE).toBe('/data/data/.triage.json');
    expect(e.WAC_VAPID_FILE).toBe('/data/data/.vapid-keys.json');
    expect(e.WAC_WEBHOOKS_FILE).toBe('/data/data/.webhooks.json');
  });

  it('chaveDaConversa: principal é o slug puro; demais prefixam a linha', async () => {
    const { chaveDaConversa } = await import('./env');
    expect(chaveDaConversa('dm-5511', 'principal')).toBe('dm-5511');
    expect(chaveDaConversa('dm-5511', 'oficina')).toBe('oficina--dm-5511');
  });

  it('ultimos4DoJid só sai de JID de telefone', async () => {
    const { ultimos4DoJid } = await import('./env');
    expect(ultimos4DoJid('5511987654321@s.whatsapp.net')).toBe('4321');
    expect(ultimos4DoJid('123456789012345@lid')).toBe('');
    expect(ultimos4DoJid(null)).toBe('');
  });
});
