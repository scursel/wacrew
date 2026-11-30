import {
  getBlockedTiles,
  layoutToSeats,
  layoutToTileMap,
} from '@/app/(painel)/escritorio/office/layout/layoutSerializer';
import { isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import { TileType, type OfficeLayout, type PlacedFurniture } from '@/app/(painel)/escritorio/office/types';

export type EscritorioTema = 'saas' | 'autocenter';

/** Bbox da oficina no fixture Autocenter V5 (espelha o gerador). */
export const AUTOCENTER_OFICINA_RECT = { c0: 26, r0: 13, w: 23, h: 21 } as const;

export type ZonaAutocenterBbox = 'recepcao' | 'vendas' | 'financeiro' | 'outros';

/** Bboxes das salas de atendimento (espelha `gerar-escritorio-autocenter.cjs` V5). */
export const AUTOCENTER_ZONA_BBOX: Record<
  ZonaAutocenterBbox,
  { c0: number; r0: number; w: number; h: number }
> = {
  recepcao: { c0: 1, r0: 2, w: 48, h: 7 },
  vendas: { c0: 1, r0: 13, w: 22, h: 10 },
  financeiro: { c0: 12, r0: 25, w: 11, h: 9 },
  outros: { c0: 1, r0: 25, w: 10, h: 9 },
};

export function tileNaOficina(col: number, row: number): boolean {
  const { c0, r0, w, h } = AUTOCENTER_OFICINA_RECT;
  return col >= c0 && col < c0 + w && row >= r0 && row < r0 + h;
}

export function normalizarTemaEscritorio(raw: string | null | undefined): EscritorioTema {
  return raw === 'autocenter' ? 'autocenter' : 'saas';
}

export function fixtureLayoutFileName(tema: EscritorioTema): string {
  return tema === 'autocenter' ? 'autocenter-layout.json' : 'default-layout.json';
}

export function isLayoutModerno(layout: unknown): layout is OfficeLayout {
  if (!layout || typeof layout !== 'object') return false;
  const o = layout as OfficeLayout;
  return o.cols >= 50 && (o.version ?? 1) >= 4;
}

export function ancoraTile(item: PlacedFurniture): { col: number; row: number } {
  return { col: item.col, row: item.row };
}

export function tilesNaOficina(): Array<{ col: number; row: number }> {
  const { c0, r0, w, h } = AUTOCENTER_OFICINA_RECT;
  const out: Array<{ col: number; row: number }> = [];
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      out.push({ col: c, row: r });
    }
  }
  return out;
}

/** Valida fixture Autocenter: âncoras, assentos e oficina bloqueada. */
export function layoutPareceAutocenter(layout: OfficeLayout): boolean {
  return layout.furniture.some((f) => f.uid === 'door-exit');
}

export function layoutTemAncorasAutocenter(layout: OfficeLayout): boolean {
  return layout.furniture.some(
    (f) => f.uid === 'door-exit' || f.uid.startsWith('seat-rec-'),
  );
}

export function validarFixtureAutocenter(layout: OfficeLayout): void {
  if (layout.cols !== 50 || layout.rows !== 36 || (layout.version ?? 0) < 4) {
    throw new Error('fixture autocenter deve ser 50×36 version ≥ 4');
  }

  const byUid = new Map(layout.furniture.map((f) => [f.uid, f]));
  const requiredUidPatterns = [
    /^seat-rec-/,
    /^post-rec$/,
    /^seat-vnd-/,
    /^post-vnd$/,
    /^seat-fin-/,
    /^post-fin$/,
    /^seat-out-/,
    /^door-exit$/,
    /^lane-wp-/,
  ];
  for (const pat of requiredUidPatterns) {
    if (![...byUid.keys()].some((uid) => pat.test(uid))) {
      throw new Error(`fixture sem âncora obrigatória: ${pat}`);
    }
  }

  const tileMap = layoutToTileMap(layout);
  const blocked = getBlockedTiles(layout.furniture);
  if (layoutPareceAutocenter(layout)) {
    for (const t of tilesNaOficina()) {
      blocked.add(`${t.col},${t.row}`);
    }
  }

  for (const seat of layoutToSeats(layout.furniture).values()) {
    const blockedSeatReach = new Set(blocked);
    blockedSeatReach.delete(`${seat.seatCol},${seat.seatRow}`);
    if (!isWalkable(seat.seatCol, seat.seatRow, tileMap, blockedSeatReach)) {
      throw new Error(`assento ${seat.uid} não é alcançável`);
    }
  }

  const door = byUid.get('door-exit');
  if (!door) throw new Error('door-exit ausente');
  const doorTile = ancoraTile(door);
  if (!isWalkable(doorTile.col, doorTile.row, tileMap, blocked)) {
    throw new Error('door-exit não é walkable');
  }

  const walkableOficina = tilesNaOficina().filter((t) => {
    const tile = tileMap[t.row]?.[t.col];
    if (tile === TileType.WALL || tile === TileType.VOID) return false;
    return isWalkable(t.col, t.row, tileMap, blocked);
  });
  if (walkableOficina.length > 0) {
    throw new Error(
      `oficina deve ficar bloqueada (${walkableOficina.length} tiles walkable no rect)`,
    );
  }
}