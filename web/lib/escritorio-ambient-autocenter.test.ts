import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';
import {
  COR_MUDA_JITTER_MS,
  COR_MUDA_MEDIA_MS,
  criarEstadoAmbient,
  intervaloTrocaCorMs,
  proximoIndiceCor,
  tickAmbientAutocenter,
  VARIANTES_CARRO,
} from './escritorio-ambient-autocenter';

function layoutMinimo(): OfficeLayout {
  return {
    version: 4 as unknown as OfficeLayout['version'],
    cols: 50,
    rows: 36,
    tiles: [],
    tileColors: [],
    furniture: [
      { uid: 'lane-wp-1', type: 'ANCHOR_VOID', col: 36, row: 28 },
      { uid: 'lane-wp-2', type: 'ANCHOR_VOID', col: 40, row: 30 },
      { uid: 'lane-wp-3', type: 'ANCHOR_VOID', col: 44, row: 28 },
    ],
  };
}

describe('intervaloTrocaCorMs', () => {
  it('fica em 60s ± 10s', () => {
    for (const r of [0, 0.25, 0.5, 0.75, 1]) {
      const ms = intervaloTrocaCorMs(() => r);
      expect(ms).toBeGreaterThanOrEqual(COR_MUDA_MEDIA_MS - COR_MUDA_JITTER_MS);
      expect(ms).toBeLessThanOrEqual(COR_MUDA_MEDIA_MS + COR_MUDA_JITTER_MS);
    }
  });
});

describe('proximoIndiceCor', () => {
  it('evita repetir a variante atual', () => {
    for (let atual = 0; atual < VARIANTES_CARRO.length; atual++) {
      const next = proximoIndiceCor(atual, () => 0.99);
      expect(next).not.toBe(atual);
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(VARIANTES_CARRO.length);
    }
  });
});

describe('scheduler de cor com timers falsos', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('troca cor após ~60s e repete no próximo intervalo', () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    const rng = vi.fn(() => 1);
    const estado = criarEstadoAmbient(layoutMinimo(), 0, rng)!;
    const corInicial = estado.corIdx;
    expect(estado.proximaCorEmMs).toBe(70_000);

    tickAmbientAutocenter(estado, 0, 69_000, rng);
    expect(estado.corIdx).toBe(corInicial);

    vi.setSystemTime(70_001);
    tickAmbientAutocenter(estado, 0, 70_001, rng);
    expect(estado.corIdx).not.toBe(corInicial);

    const segunda = estado.corIdx;
    vi.setSystemTime(140_002);
    tickAmbientAutocenter(estado, 0, 140_002, rng);
    expect(estado.corIdx).not.toBe(segunda);
  });
});

describe('criarEstadoAmbient', () => {
  it('exige pelo menos dois waypoints', () => {
    const semLane: OfficeLayout = { ...layoutMinimo(), furniture: [] };
    expect(criarEstadoAmbient(semLane, 0)).toBeNull();
    const comDois = criarEstadoAmbient(layoutMinimo(), 0);
    expect(comDois?.mecanicos).toHaveLength(2);
    expect(comDois?.waypoints.map((w) => w.uid)).toEqual(['lane-wp-1', 'lane-wp-2', 'lane-wp-3']);
  });
});