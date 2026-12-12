import { describe, expect, it } from 'vitest';
import { continuacaoDoRecorte, recortarMensagens } from './recorte-mensagens';

const msgs = Array.from({ length: 10 }, (_, i) => ({
  id: `m${i}`,
  timestamp: `2026-01-01T00:0${i}:00.000Z`,
}));

describe('recortarMensagens', () => {
  it('sem filtro: mantém as 50 mais recentes (comportamento padrão)', () => {
    const grande = Array.from({ length: 60 }, (_, i) => ({ id: `m${i}`, timestamp: `2026-01-01T00:00:${String(i).padStart(2, '0')}.000Z` }));
    const r = recortarMensagens(grande, {});
    expect(r.msgs).toHaveLength(50);
    expect(r.msgs[0].id).toBe('m10');
    expect(r.truncado).toBe(true);
  });

  it('desde + limite: devolve as N primeiras a partir de desde, em ordem cronológica', () => {
    const r = recortarMensagens(msgs, { desde: '2026-01-01T00:03:00.000Z', limite: 3 });
    expect(r.msgs.map((m) => m.id)).toEqual(['m3', 'm4', 'm5']);
    expect(r.truncado).toBe(true);
    expect(r.total_periodo).toBe(7);
  });

  it('desde + limite maior que o período: não trunca', () => {
    const r = recortarMensagens(msgs, { desde: '2026-01-01T00:08:00.000Z', limite: 5 });
    expect(r.msgs.map((m) => m.id)).toEqual(['m8', 'm9']);
    expect(r.truncado).toBe(false);
  });

  it('desde sem limite: traz tudo do período', () => {
    const r = recortarMensagens(msgs, { desde: '2026-01-01T00:05:00.000Z' });
    expect(r.msgs).toHaveLength(5);
    expect(r.truncado).toBe(false);
  });

  it('limite sem desde: continua pegando as últimas N', () => {
    const r = recortarMensagens(msgs, { limite: 2 });
    expect(r.msgs.map((m) => m.id)).toEqual(['m8', 'm9']);
    expect(r.truncado).toBe(true);
  });

  it('desde + limite: não corta grupo de mesmo timestamp no meio (sem travar a paginação)', () => {
    const iguais = [
      { id: 'a', timestamp: '2026-01-01T00:00:00.000Z' },
      { id: 'b', timestamp: '2026-01-01T00:01:00.000Z' },
      { id: 'c', timestamp: '2026-01-01T00:01:00.000Z' },
      { id: 'd', timestamp: '2026-01-01T00:01:00.000Z' },
      { id: 'e', timestamp: '2026-01-01T00:02:00.000Z' },
    ];
    const r = recortarMensagens(iguais, { desde: '2026-01-01T00:00:00.000Z', limite: 2 });
    expect(r.msgs.map((m) => m.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(r.truncado).toBe(true);
    const c = continuacaoDoRecorte(r, { desde: '2026-01-01T00:00:00.000Z', totalGrupo: 5 });
    expect(c.proximo_desde).toBe('2026-01-01T00:01:00.001Z');
  });

  it('continuação: proximo_desde é o último timestamp + 1 ms e a nota o repete', () => {
    const r = recortarMensagens(msgs, { desde: '2026-01-01T00:03:00.000Z', limite: 3 });
    const c = continuacaoDoRecorte(r, { desde: '2026-01-01T00:03:00.000Z', totalGrupo: 10 });
    expect(c.truncado).toBe(true);
    expect(c.proximo_desde).toBe('2026-01-01T00:05:00.001Z');
    expect(c.nota).toContain('desde=2026-01-01T00:05:00.001Z');
  });

  it('sem desde e truncado: nota de últimas N, sem proximo_desde', () => {
    const r = recortarMensagens(msgs, { limite: 2 });
    const c = continuacaoDoRecorte(r, { totalGrupo: 10 });
    expect(c.truncado).toBe(true);
    expect(c.proximo_desde).toBeUndefined();
    expect(c.nota).toContain('mostrando as 2 mais recentes de 10');
  });

  it('sem truncar: não adiciona campos', () => {
    const r = recortarMensagens(msgs, { desde: '2026-01-01T00:08:00.000Z', limite: 5 });
    expect(continuacaoDoRecorte(r, { desde: '2026-01-01T00:08:00.000Z', totalGrupo: 10 })).toEqual({});
  });
});
