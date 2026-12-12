import { describe, expect, it } from 'vitest';
import type { ExpedienteWebConfig } from './expediente-comum';
import { avaliarSlaPrimeiraResposta } from './sla';

const CFG: ExpedienteWebConfig = {
  ativo: true,
  timezone: 'America/Sao_Paulo',
  dias: {
    seg: ['08:00', '18:00'],
    ter: ['08:00', '18:00'],
    qua: ['08:00', '18:00'],
    qui: ['08:00', '18:00'],
    sex: ['08:00', '18:00'],
  },
  recado_dentro: '',
  recado_fora: '',
};

const ms = (iso: string) => Date.parse(iso);

describe('avaliarSlaPrimeiraResposta', () => {
  it('79% fica ok, 80% alerta, 100% estourada (meta de 100 min de expediente)', () => {
    // Segunda 08:00 BRT; meta 100 min → 80 min = 80%, 100 min = 100%.
    const inicio = '2026-10-12T11:00:00.000Z'; // 08:00 em Brasília
    expect(avaliarSlaPrimeiraResposta(inicio, ms('2026-10-12T12:19:00.000Z'), CFG, 100)).toMatchObject({
      pct: 79,
      nivel: 'ok',
    });
    expect(avaliarSlaPrimeiraResposta(inicio, ms('2026-10-12T12:20:00.000Z'), CFG, 100)).toMatchObject({
      pct: 80,
      nivel: 'alerta80',
    });
    expect(avaliarSlaPrimeiraResposta(inicio, ms('2026-10-12T12:40:00.000Z'), CFG, 100)).toMatchObject({
      pct: 100,
      nivel: 'estourada',
    });
  });

  it('fora do expediente a espera não corre: sexta 17h → segunda 9h são 120 min comerciais', () => {
    // Sex 2026-10-09 17:00 BRT (20:00Z) → seg 2026-10-12 09:00 BRT (12:00Z):
    // sexta 17–18h (60) + segunda 8–9h (60) = 120 min, não os 64h corridas.
    const r = avaliarSlaPrimeiraResposta('2026-10-09T20:00:00.000Z', ms('2026-10-12T12:00:00.000Z'), CFG, 100);
    expect(r.esperaComercialMs).toBe(120 * 60_000);
    expect(r.nivel).toBe('estourada');
  });

  it('mensagem às 21h (fora do horário) não estoura a meta até a loja abrir', () => {
    const r = avaliarSlaPrimeiraResposta('2026-10-12T00:00:00.000Z', ms('2026-10-12T03:00:00.000Z'), CFG, 30);
    // 21h–24h de domingo continua fora: zero minuto comercial.
    expect(r.esperaComercialMs).toBe(0);
    expect(r.pct).toBe(0);
    expect(r.nivel).toBe('ok');
  });

  it('sem meta, pct é null e o nível é ok mesmo com espera longa', () => {
    const r = avaliarSlaPrimeiraResposta('2026-10-12T11:00:00.000Z', ms('2026-10-13T11:00:00.000Z'), CFG, null);
    expect(r.pct).toBeNull();
    expect(r.nivel).toBe('ok');
    expect(avaliarSlaPrimeiraResposta('2026-10-12T11:00:00.000Z', ms('2026-10-12T12:00:00.000Z'), CFG, undefined).pct).toBeNull();
  });

  it('expediente desligado conta o tempo corrido', () => {
    const off: ExpedienteWebConfig = { ...CFG, ativo: false };
    const r = avaliarSlaPrimeiraResposta('2026-10-12T11:00:00.000Z', ms('2026-10-12T12:00:00.000Z'), off, 60);
    expect(r.esperaComercialMs).toBe(60 * 60_000);
    expect(r.nivel).toBe('estourada');
  });
});
