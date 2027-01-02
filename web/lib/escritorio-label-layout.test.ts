import { describe, expect, it } from 'vitest';
import {
  estimarLarguraEtiqueta,
  resolverPosicoesEtiquetas,
  type LabelLayoutItem,
} from './escritorio-label-layout';

function boxesOverlap(
  a: { x: number; y: number; w: number; h: number },
  b: { x: number; y: number; w: number; h: number },
): boolean {
  const ox = Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2);
  const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return ox > 0 && oy > 0;
}

describe('resolverPosicoesEtiquetas', () => {
  it('lida com lista vazia e item único sem deslocamento', () => {
    expect(resolverPosicoesEtiquetas([]).size).toBe(0);
    const single = resolverPosicoesEtiquetas([
      { id: 1, anchorX: 100, anchorY: 120, width: 80, height: 20, priority: 1 },
    ]);
    expect(single.get(1)).toEqual({ id: 1, x: 100, y: 120, shifted: false });
  });

  it('separa rótulos colidindo e preserva posição do item de maior prioridade', () => {
    const items: LabelLayoutItem[] = [
      { id: 1, anchorX: 200, anchorY: 150, width: 90, height: 20, priority: 10 },
      { id: 2, anchorX: 205, anchorY: 150, width: 90, height: 20, priority: 1 },
    ];
    const out = resolverPosicoesEtiquetas(items);
    const p1 = out.get(1)!;
    const p2 = out.get(2)!;
    expect(p1).toEqual({ id: 1, x: 200, y: 150, shifted: false });
    expect(p2.shifted).toBe(true);
    expect(
      boxesOverlap(
        { x: p1.x, y: p1.y, w: 90, h: 20 },
        { x: p2.x, y: p2.y, w: 90, h: 20 },
      ),
    ).toBe(false);
  });

  it('reserva espaço para a placa do setor mesmo quando o cliente está selecionado', () => {
    const placa = { x: 96, y: 48, width: 100, height: 23 };
    const cliente = { id: 1, anchorX: 95, anchorY: 50, width: 80, height: 20, priority: 100 };
    const nome = resolverPosicoesEtiquetas([cliente], [placa]).get(1)!;
    expect(nome.shifted).toBe(true);
    expect(boxesOverlap(
      { ...nome, w: cliente.width, h: cliente.height },
      { ...placa, w: placa.width, h: placa.height },
    )).toBe(false);
  });

  it('desempilha um aglomerado de 6 rótulos próximos mantendo deslocamento limitado', () => {
    const items: LabelLayoutItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: i + 1,
      anchorX: 300 + (i % 3) * 18,
      anchorY: 200 + Math.floor(i / 3) * 12,
      width: 84,
      height: 20,
      priority: i === 0 ? 5 : 1,
    }));
    const out = resolverPosicoesEtiquetas(items);
    expect(out.size).toBe(6);
    for (const item of items) {
      const pos = out.get(item.id)!;
      expect(Math.abs(pos.x - item.anchorX)).toBeLessThanOrEqual(60);
      expect(Math.abs(pos.y - item.anchorY)).toBeLessThanOrEqual(60);
    }
    const placed = items.map((it) => ({ ...out.get(it.id)!, w: it.width, h: it.height }));
    let overlaps = 0;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        if (boxesOverlap(placed[i]!, placed[j]!)) overlaps++;
      }
    }
    expect(overlaps).toBe(0);
  });

  it('estima largura limitada ao máximo configurado', () => {
    expect(estimarLarguraEtiqueta('Ana')).toBeGreaterThanOrEqual(44);
    expect(estimarLarguraEtiqueta('Nome Extremamente Longo de Cliente Autocenter')).toBe(132);
    expect(estimarLarguraEtiqueta('Nome Extremamente Longo de Cliente Autocenter', true)).toBe(104);
  });
});
