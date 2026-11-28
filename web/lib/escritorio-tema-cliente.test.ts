import { describe, expect, it } from 'vitest';
import {
  corpoSalvarLayout,
  normalizarTemaCliente,
  urlLayoutEscritorio,
} from './escritorio-tema-cliente';

describe('isolamento de save por tema', () => {
  it('autocenter nunca inclui assentos SaaS no corpo', () => {
    const body = corpoSalvarLayout('autocenter', {
      layout: { version: 4, cols: 50 },
      seats: { 'chair-ws-1': { assigned: true } },
    });
    expect(body).toEqual({ tema: 'autocenter', layout: { version: 4, cols: 50 } });
    expect(body).not.toHaveProperty('seats');
  });

  it('saas preserva layout e assentos', () => {
    const seats = { 'chair-ws-1': { assigned: true } };
    expect(corpoSalvarLayout('saas', { layout: { version: 4 }, seats })).toEqual({
      tema: 'saas',
      layout: { version: 4 },
      seats,
    });
  });

  it('reset carrega só o tema, sem assentos', () => {
    expect(corpoSalvarLayout('autocenter', { reset: true, seats: { a: 1 } })).toEqual({
      tema: 'autocenter',
      reset: true,
    });
  });

  it('url e normalização', () => {
    expect(urlLayoutEscritorio('autocenter')).toBe('/api/escritorio/layout?tema=autocenter');
    expect(urlLayoutEscritorio('saas')).toBe('/api/escritorio/layout?tema=saas');
    expect(normalizarTemaCliente('outro')).toBe('saas');
    expect(normalizarTemaCliente('autocenter')).toBe('autocenter');
  });
});
