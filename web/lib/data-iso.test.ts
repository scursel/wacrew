import { describe, expect, it } from 'vitest';
import { dataIsoUtc } from './data-iso';

describe('dataIsoUtc', () => {
  it('normaliza data-hora com offset para UTC', () => {
    expect(dataIsoUtc('2026-11-28T21:00:00-03:00')).toBe('2026-11-29T00:00:00.000Z');
  });

  it('aceita ISO em UTC e mantém o instante', () => {
    expect(dataIsoUtc('2026-11-29T00:00:00Z')).toBe('2026-11-29T00:00:00.000Z');
  });

  it('rejeita texto livre como "ontem"', () => {
    expect(dataIsoUtc('ontem')).toBeNull();
  });

  it('rejeita datas inexistentes e strings vazias', () => {
    expect(dataIsoUtc('2026-13-01')).toBeNull();
    expect(dataIsoUtc('2026-02-30T00:00:00Z')).toBeNull();
    expect(dataIsoUtc('')).toBeNull();
  });
});
