import { describe, expect, it } from 'vitest';
import {
  computeContadoresEscritorio,
  type ClienteParaContador,
} from './escritorio-contadores';

function card(p: Partial<ClienteParaContador> & { slug: string }): ClienteParaContador {
  return {
    aguardando: false,
    band: 'fresh',
    emDesenvolvimento: true,
    dmsAguardando: 0,
    ...p,
    slug: p.slug,
  };
}

describe('computeContadoresEscritorio', () => {
  it('usa clientes SaaS em_dev no tema saas', () => {
    const clientes = [
      card({ slug: 'a', emDesenvolvimento: true, aguardando: true }),
      card({ slug: 'b', emDesenvolvimento: false }),
    ];
    const r = computeContadoresEscritorio({
      tema: 'saas',
      escopo: 'em_dev',
      clientes,
      clientesAutocenter: [],
      saindoCanonico: [],
      clientesVisiveisCount: 1,
      totalMesas: 28,
    });
    expect(r.total).toBe(1);
    expect(r.aguardando).toBe(1);
  });

  it('usa clientesAutocenter no tema autocenter', () => {
    const clientesAutocenter = [
      card({
        slug: 'dm-x',
        canonico: 'dm-x',
        aguardando: true,
        band: 'hot',
        statusConversa: 'aberta',
        visivelAutocenter: true,
      }),
      card({
        slug: 'dm-y',
        canonico: 'dm-y',
        statusConversa: 'resolvida',
        visivelAutocenter: true,
      }),
    ];
    const r = computeContadoresEscritorio({
      tema: 'autocenter',
      escopo: 'em_dev',
      clientes: [card({ slug: 'saas-only', aguardando: true })],
      clientesAutocenter,
      saindoCanonico: [],
      clientesVisiveisCount: 1,
      totalMesas: 28,
    });
    expect(r.total).toBe(1);
    expect(r.urgentes).toBe(1);
    expect(r.aguardando).toBe(1);
  });
});