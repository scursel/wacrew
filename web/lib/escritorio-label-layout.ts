export interface LabelLayoutItem {
  id: number;
  anchorX: number;
  anchorY: number;
  width: number;
  height: number;
  priority: number;
}

export interface PositionedLabel {
  id: number;
  x: number;
  y: number;
  shifted: boolean;
}

interface PlacedRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const PAD_X = 4;
const PAD_Y = 3;

const CANDIDATE_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, -21],
  [-24, -14],
  [24, -14],
  [0, -40],
  [-42, -24],
  [42, -24],
  [-32, 0],
  [32, 0],
  [0, 22],
  [-28, 22],
  [28, 22],
  [-58, -14],
  [58, -14],
  [0, -58],
  [-46, -42],
  [46, -42],
];

// Grade fina de deslocamentos (passo 2px, raio 60px) usada só quando a lista
// curta acima não resolve um aglomerado sem sobreposição. Ordenada por
// penalidade de deslocamento, então o primeiro candidato sem sobreposição
// encontrado já é o ótimo — qualquer candidato com sobreposição custa pelo
// menos 10_000, acima da maior penalidade possível (6_120).
const GRID_STEP = 2;
const GRID_RADIUS = 60;

function distPenalty(dx: number, dy: number): number {
  return dx * dx * 0.65 + dy * dy + (dy > 0 ? 180 : 0);
}

let gridOffsetsCache: ReadonlyArray<readonly [number, number]> | null = null;

function gridOffsets(): ReadonlyArray<readonly [number, number]> {
  if (gridOffsetsCache) return gridOffsetsCache;
  const offsets: Array<readonly [number, number]> = [];
  for (let dy = -GRID_RADIUS; dy <= GRID_RADIUS; dy += GRID_STEP) {
    for (let dx = -GRID_RADIUS; dx <= GRID_RADIUS; dx += GRID_STEP) {
      offsets.push([dx, dy]);
    }
  }
  offsets.sort((a, b) => {
    const pa = distPenalty(a[0], a[1]);
    const pb = distPenalty(b[0], b[1]);
    if (pa !== pb) return pa - pb;
    if (a[1] !== b[1]) return a[1] - b[1];
    return a[0] - b[0];
  });
  gridOffsetsCache = offsets;
  return offsets;
}

export function estimarLarguraEtiqueta(texto: string, compact = false, expanded = false): number {
  const maxW = expanded ? 220 : compact ? 104 : 132;
  const charW = compact ? 5.8 : 6.4;
  const chrome = compact ? 22 : 26;
  return Math.min(maxW, Math.max(44, Math.ceil(texto.length * charW + chrome)));
}

function overlapArea(a: PlacedRect, b: PlacedRect): number {
  const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  if (ox <= 0) return 0;
  const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (oy <= 0) return 0;
  return ox * oy;
}

function rectFor(x: number, y: number, w: number, h: number): PlacedRect {
  const half = w / 2;
  return {
    left: x - half - PAD_X / 2,
    right: x + half + PAD_X / 2,
    top: y - PAD_Y / 2,
    bottom: y + h + PAD_Y / 2,
  };
}

/**
 * Posiciona rótulos de nomes evitando sobreposição quando vários personagens
 * ficam próximos na mesma sala. Determinístico e limitado a um raio curto
 * para cada nome continuar claramente ligado ao seu boneco.
 */
export function resolverPosicoesEtiquetas(
  items: readonly LabelLayoutItem[],
  reservados: readonly { x: number; y: number; width: number; height: number }[] = [],
): Map<number, PositionedLabel> {
  const result = new Map<number, PositionedLabel>();
  if (items.length === 0) return result;

  const sorted = [...items].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (a.anchorY !== b.anchorY) return a.anchorY - b.anchorY;
    if (a.anchorX !== b.anchorX) return a.anchorX - b.anchorX;
    return a.id - b.id;
  });

  const placed = reservados.map(({ x, y, width, height }) => rectFor(x, y, width, height));

  for (const item of sorted) {
    let best = melhorPosicao(item, CANDIDATE_OFFSETS, placed, false);
    // A lista curta não desempilha aglomerados densos (ex.: 6 rótulos
    // próximos): se o melhor candidato ainda sobrepõe algo, varre a grade
    // fina em busca de uma posição livre dentro do mesmo raio.
    if (best.overlap > 0) {
      const gridBest = melhorPosicao(item, gridOffsets(), placed, true);
      if (gridBest.score < best.score) best = gridBest;
    }

    placed.push(best.rect);
    const shifted = Math.abs(best.x - item.anchorX) >= 4 || Math.abs(best.y - item.anchorY) >= 4;
    result.set(item.id, { id: item.id, x: best.x, y: best.y, shifted });
  }

  return result;
}

interface BestPosition {
  x: number;
  y: number;
  rect: PlacedRect;
  overlap: number;
  score: number;
}

function melhorPosicao(
  item: LabelLayoutItem,
  offsets: ReadonlyArray<readonly [number, number]>,
  placed: readonly PlacedRect[],
  sortedByPenalty: boolean,
): BestPosition {
  let bestX = item.anchorX;
  let bestY = item.anchorY;
  let bestScore = Infinity;
  let bestOverlap = Infinity;
  let bestRect = rectFor(item.anchorX, item.anchorY, item.width, item.height);

  for (const [dx, dy] of offsets) {
    const cx = item.anchorX + dx;
    const cy = item.anchorY + dy;
    const candidate = rectFor(cx, cy, item.width, item.height);
    let totalOverlap = 0;
    for (const other of placed) {
      totalOverlap += overlapArea(candidate, other);
    }
    const score = totalOverlap * 10_000 + distPenalty(dx, dy);
    if (score < bestScore) {
      bestScore = score;
      bestOverlap = totalOverlap;
      bestX = cx;
      bestY = cy;
      bestRect = candidate;
      if (totalOverlap === 0 && dx === 0 && dy === 0) break;
    }
    // Na grade ordenada por penalidade, o primeiro candidato livre é o
    // ótimo: qualquer candidato com sobreposição custa >= 10_000, acima da
    // maior penalidade possível (6_120).
    if (sortedByPenalty && totalOverlap === 0) break;
  }

  return { x: bestX, y: bestY, rect: bestRect, overlap: bestOverlap, score: bestScore };
}
