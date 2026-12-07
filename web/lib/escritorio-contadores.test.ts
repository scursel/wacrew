import { describe, expect, it } from 'vitest';
import {
  computeContadoresEscritorio,
  type ClienteParaContador,
} from './escritorio-contadores';

function card(p: Partial<ClienteParaContador> & { slug: string }): ClienteParaContador {
  return {
    aguardando: false,
    band: null,
    ...p,
  };
}

describe('computeContadoresEscritorio', () => {
  it('usa clientesAutocenter excluindo resolvidas fora de saindo', () => {
    const out = computeContadoresEscritorio({
      clientesAutocenter: [
        card({ slug: 'a', canonico: 'a', aguardando: true, band: 'hot' }),
        card({ slug: 'b', canonico: 'b', statusConversa: 'resolvida' }),
        card({ slug: 'c', canonico: 'c', statusConversa: 'resolvida' }),
      ],
      saindoCanonico: ['c'],
      clientesVisiveisCount: 2,
      totalMesas: 12,
    });
    expect(out.total).toBe(2);
    expect(out.urgentes).toBe(1);
    expect(out.aguardando).toBe(1);
    expect(out.emDia).toBe(1);
    expect(out.mesasOcupadas).toBe(2);
    expect(out.mesasVazias).toBe(10);
  });
});
