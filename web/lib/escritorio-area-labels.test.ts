import { describe, expect, it } from 'vitest';
import {
  AREA_ZONES_AUTOCENTER,
  AREA_ZONES_SAAS,
  areaZonesParaTema,
} from './escritorio-area-labels';

describe('areaZonesParaTema', () => {
  it('devolve zonas do loft no tema saas', () => {
    expect(areaZonesParaTema('saas')).toEqual(AREA_ZONES_SAAS);
    expect(areaZonesParaTema('saas').some((z) => z.id === 'vila-norte')).toBe(true);
  });

  it('devolve salas Autocenter no tema autocenter', () => {
    const zonas = areaZonesParaTema('autocenter');
    expect(zonas).toEqual(AREA_ZONES_AUTOCENTER);
    expect(zonas.map((z) => z.id)).toEqual([
      'ac-recepcao',
      'ac-vendas',
      'ac-pecas',
      'ac-financeiro',
      'ac-outros',
      'ac-oficina',
      'ac-saida',
    ]);
  });
});
