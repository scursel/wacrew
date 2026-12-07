import { describe, expect, it } from 'vitest';
import {
  corpoSalvarLayout,
  lerTemaArmazenado,
  normalizarTemaCliente,
  urlLayoutEscritorio,
} from './escritorio-tema-cliente';

describe('isolamento de save autocenter', () => {
  it('autocenter nunca inclui assentos SaaS no corpo', () => {
    const seats = { 'chair-ws-1': { assigned: true } };
    expect(corpoSalvarLayout('autocenter', { layout: { version: 4 }, seats })).toEqual({
      tema: 'autocenter',
      layout: { version: 4 },
    });
  });

  it('reset carrega só o tema, sem assentos', () => {
    expect(corpoSalvarLayout('autocenter', { reset: true, seats: { a: 1 } })).toEqual({
      tema: 'autocenter',
      reset: true,
    });
  });

  it('url e normalização sempre resolvem para autocenter', () => {
    expect(urlLayoutEscritorio('autocenter')).toBe('/api/escritorio/layout?tema=autocenter');
    expect(normalizarTemaCliente('outro')).toBe('autocenter');
    expect(normalizarTemaCliente('autocenter')).toBe('autocenter');
    expect(lerTemaArmazenado(null)).toBe('autocenter');
  });
});
