import {
  getBlockedTiles,
  layoutToSeats,
  layoutToTileMap,
} from '@/app/(painel)/escritorio/office/layout/layoutSerializer';
import { isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import { TileType, type OfficeLayout, type PlacedFurniture } from '@/app/(painel)/escritorio/office/types';

export type EscritorioTema = 'saas' | 'autocenter';

/** Bbox da oficina no fixture Autocenter (espelha o gerador). */
export const AUTOCENTER_OFICINA_RECT = { c0: 31, r0: 10, w: 18, h: 24 } as const;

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
export function validarFixtureAutocenter(layout: OfficeLayout): void {
  if (layout.cols !== 50 || layout.rows !== 36 || (layout.version ?? 0) < 4) {
    throw new Error('fixture autocenter deve ser 50×36 version ≥ 4');
  }

  const byUid = new Map(layout.furniture.map((f) => [f.uid, f]));
  const requiredUidPatterns = [
    /^seat-rec-/,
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

  const interiorOficina = tilesNaOficina().filter(
    (t) => t.col > AUTOCENTER_OFICINA_RECT.c0 + 1 && t.col < AUTOCENTER_OFICINA_RECT.c0 + AUTOCENTER_OFICINA_RECT.w - 2,
  );
  if (interiorOficina.length === 0) {
    throw new Error('oficina sem tiles interiores para validar');
  }
  const walkableInterior = interiorOficina.filter((t) => {
    const tile = tileMap[t.row]?.[t.col];
    if (tile === TileType.WALL || tile === TileType.VOID) return false;
    return isWalkable(t.col, t.row, tileMap, blocked);
  });
  if (walkableInterior.length > 0) {
    throw new Error(
      `oficina deve ficar bloqueada (${walkableInterior.length} tiles walkable no interior)`,
    );
  }
}