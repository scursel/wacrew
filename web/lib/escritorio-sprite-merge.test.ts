import { describe, expect, it } from 'vitest';

import { mergeOfficeSpriteCatalog } from './escritorio-sprite-merge';

describe('mergeOfficeSpriteCatalog', () => {
  it('mantém base quando addon vazio', () => {
    const base = {
      catalog: [{ id: 'A', label: 'a', category: 'decor', width: 16, height: 16, footprintW: 1, footprintH: 1, isDesk: false }],
      sprites: { A: [['#000000']] },
    };
    expect(mergeOfficeSpriteCatalog(base, null)).toEqual(base);
  });

  it('adiciona entradas novas sem sobrescrever IDs SaaS', () => {
    const base = {
      catalog: [{ id: 'AIO_DESK', label: 'Desk', category: 'desks', width: 32, height: 32, footprintW: 2, footprintH: 2, isDesk: true }],
      sprites: { AIO_DESK: [['#111111']] },
    };
    const addon = {
      catalog: [
        { id: 'AC_CAR_SIDE', label: 'Car', category: 'decor', width: 48, height: 32, footprintW: 3, footprintH: 2, isDesk: false },
        { id: 'AIO_DESK', label: 'Hack', category: 'desks', width: 32, height: 32, footprintW: 2, footprintH: 2, isDesk: true },
      ],
      sprites: { AC_CAR_SIDE: [['#222222']], AIO_DESK: [['#999999']] },
    };
    const merged = mergeOfficeSpriteCatalog(base, addon);
    expect(merged.catalog).toHaveLength(2);
    expect(merged.catalog.map((c) => c.id)).toEqual(['AIO_DESK', 'AC_CAR_SIDE']);
    expect(merged.sprites.AIO_DESK[0][0]).toBe('#111111');
    expect(merged.sprites.AC_CAR_SIDE[0][0]).toBe('#222222');
  });

  it('ignora addon sem sprite correspondente', () => {
    const base = {
      catalog: [],
      sprites: {},
    };
    const merged = mergeOfficeSpriteCatalog(base, {
      catalog: [{ id: 'GHOST', label: 'x', category: 'decor', width: 16, height: 16, footprintW: 1, footprintH: 1, isDesk: false }],
      sprites: {},
    });
    expect(merged.catalog).toHaveLength(0);
  });
});