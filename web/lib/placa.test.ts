import { describe, expect, it } from 'vitest';
import { formatarPlaca, medidaPneuPareceValida, normalizarPlaca, parecePlaca, placaValida } from './placa';

describe('placa', () => {
  it('normaliza removendo tudo que não é letra/dígito', () => {
    expect(normalizarPlaca('abc-1d23')).toBe('ABC1D23');
    expect(normalizarPlaca(' ABC 1234 ')).toBe('ABC1234');
    expect(normalizarPlaca('abc1d23')).toBe('ABC1D23');
  });

  it('valida Mercosul e antiga, nas duas grafias', () => {
    expect(placaValida('ABC1D23')).toBe(true);
    expect(placaValida('abc1d23')).toBe(true);
    expect(placaValida('ABC-1234')).toBe(true);
    expect(placaValida('ABC1234')).toBe(true);
    expect(placaValida('BRA2E19')).toBe(true);
  });

  it('recusa o que não é placa', () => {
    expect(placaValida('')).toBe(false);
    expect(placaValida('AB1234')).toBe(false);
    expect(placaValida('ABCD123')).toBe(false);
    expect(placaValida('ABC12345')).toBe(false);
    expect(placaValida('1234567')).toBe(false);
  });

  it('formata antiga com hífen e Mercosul sem', () => {
    expect(formatarPlaca('ABC1234')).toBe('ABC-1234');
    expect(formatarPlaca('abc-1234')).toBe('ABC-1234');
    expect(formatarPlaca('ABC1D23')).toBe('ABC1D23');
    expect(formatarPlaca('xyz9a87')).toBe('XYZ9A87');
  });

  it('parecePlaca acha a placa no meio do texto livre', () => {
    expect(parecePlaca('Civic 2021 · ABC-1234')).toBe('ABC1234');
    expect(parecePlaca('placa: xyz9a87, azul')).toBe('XYZ9A87');
    expect(parecePlaca('Gol branco sem placa')).toBe('');
    expect(parecePlaca('')).toBe('');
  });

  it('medida de pneu no formato frouxo', () => {
    expect(medidaPneuPareceValida('205/55 R16')).toBe(true);
    expect(medidaPneuPareceValida('195/65R15 91H')).toBe(true);
    expect(medidaPneuPareceValida('pneu aro 16')).toBe(false);
  });
});
