import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';

import { OfficeState } from '@/app/(painel)/escritorio/office/engine/officeState';
import { buildDynamicCatalog } from '@/app/(painel)/escritorio/office/layout/furnitureCatalog';
import { getBlockedTiles } from '@/app/(painel)/escritorio/office/layout/layoutSerializer';
import { findPath, isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';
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

  it('mantém rota da entrada sul até os assentos e restringe as duas alas da oficina', () => {
    const office = new OfficeState();
    office.rebuildFromLayout(layout);
    const door = layout.furniture.find((item) => item.uid === 'door-exit')!;
    const { tileMap, blockedTiles, seats } = office;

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
});
