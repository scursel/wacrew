import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OfficeLayout } from '@/app/(painel)/escritorio/office/types';
import {
  getBlockedTiles,
  layoutToTileMap,
} from '@/app/(painel)/escritorio/office/layout/layoutSerializer';
import { isWalkable } from '@/app/(painel)/escritorio/office/layout/tileMap';
import {
  AUTOCENTER_OFICINA_RECT,
  tileNaOficina,
  fixtureLayoutPath,
  validarFixtureAutocenter,
} from './escritorio-layout-tema';
import { layoutPareceAutocenter, tilesNaOficina } from './escritorio-layout-tema-core';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

async function carregarFixtureAutocenter(): Promise<OfficeLayout> {
  const raw = await readFile(join(webRoot, 'public', 'assets', 'autocenter-layout.json'), 'utf8');
  return JSON.parse(raw) as OfficeLayout;
}

describe('validarFixtureAutocenter', () => {
  it('aceita autocenter-layout.json gerado', async () => {
    const layout = await carregarFixtureAutocenter();
    expect(() => validarFixtureAutocenter(layout)).not.toThrow();
  });

  it('player não alcança a oficina a partir da recepção', async () => {
    const layout = await carregarFixtureAutocenter();
    validarFixtureAutocenter(layout);
    const tileMap = layoutToTileMap(layout);
    const blocked = getBlockedTiles(layout.furniture);
    if (layoutPareceAutocenter(layout)) {
      for (const t of tilesNaOficina()) blocked.add(`${t.col},${t.row}`);
    }
    const start = { col: 8, row: 7 };
    const visitados = new Set<string>([`${start.col},${start.row}`]);
    const fila = [start];
    let alcançaOficina = false;
    while (fila.length > 0) {
      const cur = fila.shift()!;
      if (tileNaOficina(cur.col, cur.row)) {
        alcançaOficina = true;
        break;
      }
      for (const [dc, dr] of [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ] as const) {
        const nc = cur.col + dc;
        const nr = cur.row + dr;
        const key = `${nc},${nr}`;
        if (visitados.has(key)) continue;
        if (!isWalkable(nc, nr, tileMap, blocked)) continue;
        visitados.add(key);
        fila.push({ col: nc, row: nr });
      }
    }
    expect(alcançaOficina).toBe(false);
    const { c0, r0, w, h } = AUTOCENTER_OFICINA_RECT;
    for (let r = r0; r < r0 + h; r++) {
      for (let c = c0; c < c0 + w; c++) {
        expect(isWalkable(c, r, tileMap, blocked)).toBe(false);
      }
    }
  });
});

describe('persistência por tema', () => {
  let tmp: string;
  const layoutPatch = { version: 4, cols: 50, rows: 36, tiles: [], furniture: [] as never[] };

  beforeEach(async () => {
    vi.resetModules();
    tmp = await mkdtemp(join(tmpdir(), 'wac-esc-layout-'));
    await mkdir(join(tmp, 'public', 'assets'), { recursive: true });
    await writeFile(
      join(tmp, 'public', 'assets', 'default-layout.json'),
      JSON.stringify({ version: 4, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'saas-fixture' }),
    );
    await writeFile(
      join(tmp, 'public', 'assets', 'autocenter-layout.json'),
      JSON.stringify({ version: 4, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'autocenter-fixture' }),
    );
    process.env.WAC_DATA_DIR = tmp;
  });

  afterEach(async () => {
    delete process.env.WAC_DATA_DIR;
    vi.resetModules();
    await rm(tmp, { recursive: true, force: true });
  });

  it('round-trip SaaS grava layout e assentos isolados', async () => {
    vi.resetModules();
    const { salvarLayoutEscritorio: salvar, lerAssentosSalvos: lerSeats } = await import(
      './escritorio-layout-tema'
    );
    await salvar('saas', {
      layout: { ...layoutPatch, tag: 'saas-save' },
      seats: { 'chair-ws-1': { assigned: true } },
    });
    const rawLayout = await readFile(join(tmp, '.escritorio-layout.json'), 'utf8');
    expect(JSON.parse(rawLayout).tag).toBe('saas-save');
    const seats = await lerSeats('saas');
    expect(seats['chair-ws-1']).toEqual({ assigned: true });
  });

  it('round-trip Autocenter não grava assentos SaaS', async () => {
    vi.resetModules();
    await writeFile(
      join(tmp, '.escritorio-assentos.json'),
      JSON.stringify({ 'chair-ws-1': { assigned: true } }),
    );
    const { lerLayoutSalvoOuFixture: ler, salvarLayoutEscritorio: salvar } = await import(
      './escritorio-layout-tema'
    );
    const acBase = await ler('autocenter', webRoot);
    await salvar('autocenter', {
      layout: { ...acBase, tag: 'ac-save' },
      seats: { hacked: true },
    });
    const rawLayout = await readFile(join(tmp, '.escritorio-layout-autocenter.json'), 'utf8');
    expect(JSON.parse(rawLayout).tag).toBe('ac-save');
    const seatsBefore = JSON.parse(await readFile(join(tmp, '.escritorio-assentos.json'), 'utf8'));
    expect(seatsBefore['chair-ws-1']).toEqual({ assigned: true });
    expect(seatsBefore.hacked).toBeUndefined();
    const { lerAssentosSalvos: lerSeatsAc } = await import('./escritorio-layout-tema');
    const seatsAutocenter = await lerSeatsAc('autocenter');
    expect(seatsAutocenter).toEqual({});
    await expect(salvar('autocenter', { layout: layoutPatch })).rejects.toThrow(/âncora/);
  });

  it('reset por tema repõe fixture correto', async () => {
    vi.resetModules();
    await writeFile(
      join(tmp, '.escritorio-layout.json'),
      JSON.stringify({ version: 4, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'stale-saas' }),
    );
    await writeFile(
      join(tmp, '.escritorio-layout-autocenter.json'),
      JSON.stringify({ version: 4, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'stale-ac' }),
    );
    const cwd = tmp;
    const { lerLayoutSalvoOuFixture: ler, resetarLayoutEscritorio: reset } = await import(
      './escritorio-layout-tema'
    );
    await reset('saas', cwd);
    await reset('autocenter', cwd);
    const saas = await ler('saas', cwd);
    const ac = await ler('autocenter', cwd);
    expect((saas as { tag?: string }).tag).toBe('saas-fixture');
    expect((ac as { tag?: string }).tag).toBe('autocenter-fixture');
  });

  it('fixture com version maior substitui layout persistido antigo', async () => {
    vi.resetModules();
    await writeFile(
      join(tmp, 'public', 'assets', 'autocenter-layout.json'),
      JSON.stringify({ version: 5, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'fixture-v5' }),
    );
    await writeFile(
      join(tmp, '.escritorio-layout-autocenter.json'),
      JSON.stringify({ version: 4, cols: 50, rows: 36, tiles: [], furniture: [], tag: 'salvo-v4' }),
    );
    const { lerLayoutSalvoOuFixture: ler } = await import('./escritorio-layout-tema');
    const ac = await ler('autocenter', tmp);
    expect((ac as { tag?: string }).tag).toBe('fixture-v5');
  });
});

describe('salvarLayoutEscritorio validação', () => {
  let tmp: string;

  beforeEach(async () => {
    vi.resetModules();
    tmp = await mkdtemp(join(tmpdir(), 'wac-esc-layout-val-'));
    await mkdir(join(tmp, 'public', 'assets'), { recursive: true });
    process.env.WAC_DATA_DIR = tmp;
  });

  afterEach(async () => {
    delete process.env.WAC_DATA_DIR;
    vi.resetModules();
    await rm(tmp, { recursive: true, force: true });
  });

  it('recusa layout não-moderno e Autocenter no arquivo SaaS', async () => {
    const { salvarLayoutEscritorio: salvar } = await import('./escritorio-layout-tema');
    await expect(salvar('saas', { layout: { version: 1, cols: 10, rows: 10, tiles: [], furniture: [] } })).rejects.toThrow(
      /moderno/i,
    );
    const autocenterStub = {
      version: 4,
      cols: 50,
      rows: 36,
      tiles: new Array(50 * 36).fill(1),
      furniture: [{ uid: 'door-exit', type: 'ANCHOR_VOID', col: 1, row: 1 }],
    };
    await expect(salvar('saas', { layout: autocenterStub })).rejects.toThrow(/Autocenter/i);
  });
});

describe('fixtureLayoutPath', () => {
  it('resolve nomes por tema', () => {
    expect(fixtureLayoutPath('saas', webRoot).endsWith('default-layout.json')).toBe(true);
    expect(fixtureLayoutPath('autocenter', webRoot).endsWith('autocenter-layout.json')).toBe(true);
  });
});