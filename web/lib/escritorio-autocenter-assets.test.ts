import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { OfficeState, PLAYER_ID } from '@/app/(painel)/escritorio/office/engine/officeState';
import { buildDynamicCatalog } from '@/app/(painel)/escritorio/office/layout/furnitureCatalog';
import { getBlockedTiles, layoutToTileMap } from '@/app/(painel)/escritorio/office/layout/layoutSerializer';
import { findPath, isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import { zoomParaPlanta } from '@/app/(painel)/escritorio/office/toolUtils';
import { TILE_SIZE, TileType, type OfficeLayout } from '@/app/(painel)/escritorio/office/types';
import { extrairWaypoints } from './escritorio-ambient-autocenter';
import { mergeOfficeSpriteCatalog } from './escritorio-sprite-merge';

const webRoot = join(import.meta.dirname, '..');

describe('autocenter layout vs sprite merge', () => {
  let layout: OfficeLayout;
  let merged: ReturnType<typeof mergeOfficeSpriteCatalog>;

  beforeAll(async () => {
    const base = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'office-sprites-bundle.json'), 'utf8'),
    );
    const addon = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'autocenter-sprites-addon.json'), 'utf8'),
    );
    layout = JSON.parse(
      await readFile(join(webRoot, 'public', 'assets', 'autocenter-layout.json'), 'utf8'),
    );

    merged = mergeOfficeSpriteCatalog(
      { catalog: base.catalog, sprites: base.sprites },
      { catalog: addon.catalog, sprites: addon.sprites },
    );
    buildDynamicCatalog(merged);
  });

  it('todos os tipos do layout existem após merge', () => {
    const ids = new Set(Object.keys(merged.sprites));

    const missing: string[] = [];
    for (const item of layout.furniture ?? []) {
      const t = item.type;
      if (!t || t === 'ANCHOR_VOID') continue;
      if (!ids.has(t)) missing.push(t);
    }
    expect(missing, missing.join(', ')).toEqual([]);
  });

  it('encaixa as duas colunas e o carro nos sete pórticos da oficina', () => {
    const porticos = layout.furniture.filter((item) => item.type === 'AC_LIFT_STATIC');
    expect(porticos).toHaveLength(7);
    for (const { col, row } of porticos) {
      expect(layout.furniture).toEqual(expect.arrayContaining([
        expect.objectContaining({ type: 'AC_LIFT_POST_L', col, row }),
        expect.objectContaining({ type: 'AC_LIFT_POST_R', col: col + 4, row }),
        expect.objectContaining({ type: expect.stringMatching(/^AC_CAR_SIDE/), col: col + 1, row: row + 1 }),
      ]));
    }
  });

  it('reserva espaço para os controles ao enquadrar a planta mesmo em telas pequenas', () => {
    for (const [width, height, dpr] of [
      [1006, 719, 1], [1560, 1031, 1], [1080, 815, 2], [1108, 599, 1], [360, 589, 2], [390, 693, 1],
    ]) {
      const zoom = zoomParaPlanta({ width, height }, layout, dpr);
      expect(zoom * TILE_SIZE * layout.cols).toBeLessThanOrEqual((width - 24) * dpr);
      expect(zoom * TILE_SIZE * layout.rows).toBeLessThanOrEqual((height - 94) * dpr);
      expect(Number.isInteger(zoom * 24)).toBe(true);
    }
  });

  it('mantém os móveis de piso dentro das salas e dos corredores', () => {
    const tileMap = layoutToTileMap(layout);
    const wallTypes = new Set(
      merged.catalog.filter((entry) => entry.canPlaceOnWalls).map((entry) => entry.id),
    );
    const floorFurniture = layout.furniture.filter((item) => !wallTypes.has(item.type));
    const noObstacles = new Set<string>();

    for (const tile of getBlockedTiles(floorFurniture)) {
      const [col, row] = tile.split(',').map(Number);
      expect(isWalkable(col, row, tileMap, noObstacles), tile).toBe(true);
    }
  });

  it('mantém rota da entrada sul até os assentos e restringe as duas alas da oficina', () => {
    const office = new OfficeState();
    office.rebuildFromLayout(layout);
    const door = layout.furniture.find((item) => item.uid === 'door-exit')!;
    const { tileMap, blockedTiles, seats } = office;
    const player = office.characters.get(PLAYER_ID)!;
    expect(player.tileCol).toBe(door.col);
    expect(player.tileRow).toBe(door.row - 2);
    expect(isWalkable(player.tileCol, player.tileRow, tileMap, blockedTiles)).toBe(true);

    for (const col of [23, 24, 25, 26]) {
      expect(isWalkable(col, layout.rows - 1, tileMap, blockedTiles)).toBe(true);
    }
    expect(isWalkable(door.col, door.row, tileMap, blockedTiles)).toBe(true);
    for (const seat of seats.values()) {
      if (!seat.uid.startsWith('seat-')) continue;
      expect(findPath(seat.seatCol, seat.seatRow, door.col, door.row, tileMap, blockedTiles), seat.uid)
        .not.toHaveLength(0);
    }
    const furnitureTiles = getBlockedTiles(layout.furniture);
    for (const [col, row] of [[11, 32], [37, 23]]) {
      expect(isWalkable(col, row, tileMap, furnitureTiles)).toBe(true);
      expect(isWalkable(col, row, tileMap, blockedTiles)).toBe(false);
    }
  });

  it('reserva uma pista livre para o carro ambiente dentro da oficina', () => {
    const office = new OfficeState();
    office.rebuildFromLayout(layout);
    const furnitureTiles = getBlockedTiles(layout.furniture);
    const waypoints = extrairWaypoints(layout.furniture);

    expect(waypoints.length).toBeGreaterThanOrEqual(3);
    for (const [i, waypoint] of waypoints.entries()) {
      const next = waypoints[(i + 1) % waypoints.length]!;
      const steps = Math.max(Math.abs(next.col - waypoint.col), Math.abs(next.row - waypoint.row));
      expect(steps, waypoint.uid).toBeGreaterThan(0);

      for (let step = 0; step <= steps; step++) {
        const col = Math.round(waypoint.col + (next.col - waypoint.col) * step / steps);
        const row = Math.round(waypoint.row + (next.row - waypoint.row) * step / steps);
        for (const offset of [-1, 0, 1]) {
          expect(isWalkable(col + offset, row, office.tileMap, furnitureTiles), waypoint.uid)
            .toBe(true);
          expect(isWalkable(col + offset, row, office.tileMap, office.blockedTiles), waypoint.uid)
            .toBe(false);
        }
      }
    }
  });

  it('mantém o corredor sul livre e bloqueia as soleiras de serviço', () => {
    const office = new OfficeState();
    office.rebuildFromLayout(layout);
    const { tileMap, blockedTiles } = office;

    for (let row = 10; row < layout.rows; row++) {
      for (const col of [23, 24, 25, 26]) {
        expect(isWalkable(col, row, tileMap, blockedTiles), `${col},${row}`).toBe(true);
      }
    }
    for (const [col, row] of [[22, 29], [22, 30], [27, 18], [27, 19], [27, 29], [27, 30]]) {
      expect(tileMap[row][col], `${col},${row}`).toBe(TileType.FLOOR_7);
      expect(isWalkable(col, row, tileMap, blockedTiles), `${col},${row}`).toBe(false);
    }
    expect(isWalkable(22, 18, tileMap, blockedTiles)).toBe(true);
    expect(isWalkable(11, 24, tileMap, blockedTiles)).toBe(true);
  });
});
