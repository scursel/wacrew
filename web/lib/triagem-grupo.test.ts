import { describe, expect, it } from 'vitest';
import { triagemDoGrupo } from './triagem-grupo';

const ESTADO = {
  resolved: { 'dm-5511999999999': '2026-11-25T10:00:00.000Z' },
  status: {},
  autonomo: { 'dm-123456789012345': true },
  alertar: { 'dm-123456789012345': true },
  sinaisIgnorados: {
    'dm-123456789012345|espera': '2026-11-25T11:00:00.000Z',
    'dm-5511999999999|espera': '2026-11-25T11:05:00.000Z',
    'outro|espera': '2026-11-25T12:00:00.000Z',
  },
  notas: { outro: 'não vaza' },
};

describe('triagemDoGrupo (irmãos de DM partida)', () => {
  it('valor gravado no irmão LID aparece para a conversa do telefone', () => {
    const r = triagemDoGrupo(ESTADO, ['dm-5511999999999', 'dm-123456789012345']);
    expect(r.autonomo).toBe(true);
    expect(r.alertar).toBe(true);
    expect(r.resolved).toBe('2026-11-25T10:00:00.000Z');
  });

  it('sinaisIgnorados junta os dois lados e não traz outro chat', () => {
    const r = triagemDoGrupo(ESTADO, ['dm-5511999999999', 'dm-123456789012345']) as {
      sinaisIgnorados: Record<string, string> | null;
    };
    expect(r.sinaisIgnorados).toEqual({
      espera: '2026-11-25T11:05:00.000Z',
    });
  });

  it('sem nenhum irmão com valor, as chaves viram null', () => {
    const r = triagemDoGrupo(ESTADO, ['grupo-x']);
    expect(r.autonomo).toBeNull();
    expect(r.sinaisIgnorados).toBeNull();
    expect(r.notas).toBeNull();
  });
});
