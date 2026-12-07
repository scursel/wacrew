import { describe, expect, it } from 'vitest';
import { AREA_ZONES_AUTOCENTER, areaZonesParaTema } from './escritorio-area-labels';

describe('areaZonesParaTema', () => {
  it('devolve salas Autocenter', () => {
    expect(areaZonesParaTema('autocenter')).toEqual(AREA_ZONES_AUTOCENTER);
    expect(areaZonesParaTema().some((z) => z.id === 'ac-oficina')).toBe(true);
  });
});
