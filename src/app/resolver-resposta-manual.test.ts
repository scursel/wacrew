import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  deveResolver,
  ResolverRespostaManual,
  resolverViaPainel,
} from './resolver-resposta-manual';

const SLUG = 'dm-5547999990000';
const t = (iso: string) => new Date(iso);
const ms = (iso: string) => Date.parse(iso);

describe('deveResolver', () => {
  const resposta = ms('2026-12-21T10:05:00Z');

  it('resolve quando o cliente escreveu antes da resposta e o corte gravado é anterior', () => {
    expect(deveResolver(ms('2026-12-21T10:00:00Z'), resposta, 0)).toBe(true);
  });
  it('resolve conversa sem mensagem do cliente conhecida (a última é a do operador)', () => {
    expect(deveResolver(0, resposta, 0)).toBe(true);
  });
  it('não resolve quando o cliente escreveu depois da resposta', () => {
    expect(deveResolver(ms('2026-12-21T10:06:00Z'), resposta, 0)).toBe(false);
  });
  it('empate no mesmo segundo não resolve (não dá para saber quem veio antes)', () => {
    expect(deveResolver(resposta, resposta, 0)).toBe(false);
  });
  it('não resolve de novo o que já está resolvido até essa resposta', () => {
    expect(deveResolver(ms('2026-12-21T10:00:00Z'), resposta, resposta)).toBe(false);
  });
  it('balão de acompanhamento depois de resolvido resolve de novo, com o corte novo', () => {
    expect(deveResolver(ms('2026-12-21T10:00:00Z'), resposta, ms('2026-12-21T10:01:00Z'))).toBe(
      true,
    );
  });
});

describe('ResolverRespostaManual', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(ms('2026-12-21T10:05:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  function criar(ultimoInbound: string | null, corte: string | null = null) {
    let inbound = ultimoInbound ? ms(ultimoInbound) : 0;
    let corteMs = corte ? ms(corte) : 0;
    const resolver = vi.fn(async (_slug: string, iso: string) => {
      corteMs = ms(iso);
    });
    const r = new ResolverRespostaManual({
      ultimoInboundMs: async () => inbound,
      corteAtualMs: async () => corteMs,
      resolver,
      esperaMs: 60_000,
    });
    return { r, resolver, setInbound: (iso: string) => (inbound = ms(iso)) };
  }

  it('resolve uma vez, com o corte na última resposta da rajada, depois da espera', async () => {
    const { r, resolver } = criar('2026-12-21T10:00:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    await vi.advanceTimersByTimeAsync(30_000);
    r.aoResponder(SLUG, t('2026-12-21T10:05:30Z'));
    await vi.advanceTimersByTimeAsync(59_000);
    expect(resolver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(resolver).toHaveBeenCalledWith(SLUG, '2026-12-21T10:05:30.000Z');
  });

  it('cliente escreveu durante a espera: não resolve', async () => {
    const { r, resolver, setInbound } = criar('2026-12-21T10:00:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    setInbound('2026-12-21T10:05:20Z');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('relógio do aparelho adiantado: o corte nunca passa da hora do coletor', async () => {
    const { r, resolver } = criar('2026-12-21T10:00:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:07:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resolver).toHaveBeenCalledWith(SLUG, '2026-12-21T10:05:00.000Z');
  });

  it('já resolvida até essa resposta (no painel ou antes do reinício): não repete', async () => {
    const { r, resolver } = criar('2026-12-21T10:00:00Z', '2026-12-21T10:05:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resolver).not.toHaveBeenCalled();
  });

  it('balão de acompanhamento depois de resolvido resolve de novo', async () => {
    const { r, resolver } = criar('2026-12-21T10:00:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    vi.setSystemTime(ms('2026-12-21T10:10:00Z'));
    r.aoResponder(SLUG, t('2026-12-21T10:10:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resolver).toHaveBeenCalledTimes(2);
    expect(resolver).toHaveBeenLastCalledWith(SLUG, '2026-12-21T10:10:00.000Z');
  });

  it('falha ao resolver avisa e não derruba nada', async () => {
    const aoFalhar = vi.fn();
    const r = new ResolverRespostaManual({
      ultimoInboundMs: async () => 0,
      corteAtualMs: async () => 0,
      resolver: async () => {
        throw new Error('painel fora');
      },
      esperaMs: 60_000,
      aoFalhar,
    });
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(aoFalhar).toHaveBeenCalledWith(expect.any(Error), SLUG);
  });

  it('parar cancela o que estava esperando', async () => {
    const { r, resolver } = criar('2026-12-21T10:00:00Z');
    r.aoResponder(SLUG, t('2026-12-21T10:05:00Z'));
    r.parar();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(resolver).not.toHaveBeenCalled();
  });
});

describe('resolverViaPainel', () => {
  it('chama o resolver do painel com a chave da conversa e Basic', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const resolver = resolverViaPainel({
      porta: 3000,
      usuario: 'dono',
      senha: 'segredo',
      chave: (s) => `oficina--${s}`,
      fetchFn,
    });
    await resolver(SLUG, '2026-12-21T10:05:00.000Z');
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://127.0.0.1:3000/api/triage');
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'resolved',
      slug: `oficina--${SLUG}`,
      value: '2026-12-21T10:05:00.000Z',
    });
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('dono:segredo').toString('base64')}`,
    );
  });

  it('erro HTTP do painel vira exceção', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 401 }));
    const resolver = resolverViaPainel({ porta: 3000, chave: (s) => s, fetchFn });
    await expect(resolver(SLUG, '2026-12-21T10:05:00.000Z')).rejects.toThrow(/401/);
  });
});
