import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rotasPainel } from '@/lib/rotas-painel';
import { enviarArquivo } from './enviar-arquivo';

const rotas = rotasPainel('dono');
const recusa = (regra: string) =>
  Response.json({ error: `anti-flood (${regra})`, anti_flood: { regra, limite: 3, atual: 2 } }, { status: 429 });
const enviar = () =>
  enviarArquivo(
    rotas,
    rotas.enviarMidia('dm-1', '1@s.whatsapp.net')!,
    new File(['x'], 'image.png', { type: 'image/png' }),
    '',
    undefined,
    { idempotencia: 'id-1', contaEsperada: 'dono' },
  );

describe('enviarArquivo com o intervalo do anti-flood', () => {
  const fetchFalso = vi.fn<typeof fetch>();
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchFalso);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetchFalso.mockReset();
  });

  it('espera o intervalo e reenvia com a mesma idempotência', async () => {
    fetchFalso.mockResolvedValueOnce(recusa('intervalo')).mockResolvedValueOnce(Response.json({ ok: true }));
    const envio = enviar();
    envio.catch(() => {});
    await vi.advanceTimersByTimeAsync(1999);
    expect(fetchFalso).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    await envio;
    expect(fetchFalso).toHaveBeenCalledTimes(2);
    for (const [, init] of fetchFalso.mock.calls) expect((init?.body as FormData).get('idempotencia')).toBe('id-1');
  });

  it('desiste depois de três tentativas', async () => {
    fetchFalso.mockImplementation(async () => recusa('intervalo'));
    const envio = expect(enviar()).rejects.toThrow('anti-flood (intervalo)');
    await vi.runAllTimersAsync();
    await envio;
    expect(fetchFalso).toHaveBeenCalledTimes(3);
  });

  it('não insiste quando a recusa é de outro limite', async () => {
    fetchFalso.mockResolvedValueOnce(recusa('ritmo_10min'));
    await expect(enviar()).rejects.toThrow('ritmo_10min');
    expect(fetchFalso).toHaveBeenCalledTimes(1);
  });
});
