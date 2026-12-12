import { describe, expect, it } from 'vitest';
import { diaBrtDaMensagem, mensagensDoDiaBrt, validarDataDia } from './resumo-dia';

describe('resumo_do_dia: dia em Brasília', () => {
  it('mensagem às 23:00 BRT (02:00 UTC do dia seguinte) pertence ao dia BRT', () => {
    // 2026-12-07 23:00 BRT = 2026-12-08 02:00 UTC
    expect(diaBrtDaMensagem('2026-12-08T02:00:00.000Z')).toBe('2026-12-07');
  });

  it('filtra o dia pelo calendário de Brasília, não pelo UTC', () => {
    const msgs = [
      { timestamp: '2026-12-07T02:59:00.000Z', id: 'antes' }, // 06/12 23:59 BRT
      { timestamp: '2026-12-07T03:00:00.000Z', id: 'inicio' }, // 07/12 00:00 BRT
      { timestamp: '2026-12-08T01:30:00.000Z', id: 'fim' }, // 07/12 22:30 BRT
      { timestamp: '2026-12-08T02:00:00.000Z', id: 'depois' }, // 07/12 23:00 BRT
      { timestamp: '2026-12-08T03:00:00.000Z', id: 'seguinte' }, // 08/12 00:00 BRT
    ];
    expect(mensagensDoDiaBrt(msgs, '2026-12-07').map((m) => m.id)).toEqual(['inicio', 'fim', 'depois']);
  });
});

describe('resumo_do_dia: validação de data', () => {
  it('aceita YYYY-MM-DD real', () => {
    expect(validarDataDia('2026-12-07')).toBe('2026-12-07');
  });

  it('rejeita texto livre com mensagem clara', () => {
    expect(() => validarDataDia('ontem')).toThrow('data inválida "ontem": use YYYY-MM-DD');
  });

  it('rejeita formato errado e data inexistente', () => {
    expect(() => validarDataDia('07/12/2026')).toThrow('use YYYY-MM-DD');
    expect(() => validarDataDia('2026-02-30')).toThrow('use YYYY-MM-DD');
  });
});
