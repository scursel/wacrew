import type { OfficeLayout, PlacedFurniture } from '@/app/(painel)/escritorio/office/types';
import { Direction, TILE_SIZE } from '@/app/(painel)/escritorio/office/types';
import { AUTOCENTER_OFICINA_RECT } from './escritorio-layout-tema-core';

export const COR_MUDA_MEDIA_MS = 60_000;
export const COR_MUDA_JITTER_MS = 10_000;

/** Variantes bakeadas no addon Autocenter (MinZinn / procedural). */
export const VARIANTES_CARRO = [
  'AC_CAR_SIDE_BLUE',
  'AC_CAR_SIDE_GREEN',
  'AC_CAR_SIDE_YELLOW',
  'AC_CAR_SIDE_SILVER',
  'AC_CAR_SIDE_BLACK',
  'AC_CAR_SIDE',
] as const;

export type VarianteCarroId = (typeof VARIANTES_CARRO)[number];

export const VEICULO_LARGURA_PX = 48;
export const VEICULO_ALTURA_PX = 32;
const MECANICO_VEL_PX_S = 36;
const MECANICO_FRAME_S = 0.15;
const CARRO_VEL_PX_S = 28;

/** Tiles decorativos na oficina — só camada ambient, fora da pista do carro (rows 22..25). */
const MECANICO_TILES: Array<{ col: number; row: number }> = [
  { col: 35, row: 20 },
  { col: 38, row: 20 },
  { col: 41, row: 20 },
  { col: 44, row: 20 },
  { col: 37, row: 19 },
  { col: 41, row: 19 },
];

export function intervaloTrocaCorMs(aleatorio: () => number): number {
  const j = (aleatorio() * 2 - 1) * COR_MUDA_JITTER_MS;
  return Math.max(5_000, COR_MUDA_MEDIA_MS + j);
}

export function proximoIndiceCor(atual: number, aleatorio: () => number): number {
  const n = VARIANTES_CARRO.length;
  if (n <= 1) return 0;
  const salto = 1 + (Math.floor(aleatorio() * (n - 1)) % (n - 1));
  return (atual + salto) % n;
}

export interface WaypointLane {
  col: number;
  row: number;
  uid: string;
}

export function extrairWaypoints(furniture: PlacedFurniture[]): WaypointLane[] {
  return furniture
    .filter((f) => f.uid.startsWith('lane-wp-'))
    .sort((a, b) => a.uid.localeCompare(b.uid, undefined, { numeric: true }))
    .map((f) => ({ col: f.col, row: f.row, uid: f.uid }));
}

function tileNaOficina(col: number, row: number): boolean {
  const { c0, r0, w, h } = AUTOCENTER_OFICINA_RECT;
  return col >= c0 && col < c0 + w && row >= r0 && row < r0 + h;
}

function centroTile(col: number, row: number): { x: number; y: number } {
  return { x: col * TILE_SIZE + TILE_SIZE / 2, y: row * TILE_SIZE + TILE_SIZE / 2 };
}

function escolherAlvoMecanico(
  pos: { x: number; y: number },
  aleatorio: () => number,
): { x: number; y: number } {
  const candidatos = MECANICO_TILES.filter((t) => tileNaOficina(t.col, t.row)).map((t) =>
    centroTile(t.col, t.row),
  );
  if (candidatos.length === 0) return pos;
  const outros = candidatos.filter(
    (c) => Math.abs(c.x - pos.x) + Math.abs(c.y - pos.y) > TILE_SIZE,
  );
  const pool = outros.length > 0 ? outros : candidatos;
  const idx = Math.min(pool.length - 1, Math.floor(aleatorio() * pool.length));
  return pool[idx]!;
}

function dirEntre(ax: number, ay: number, bx: number, by: number): Direction {
  const dx = bx - ax;
  const dy = by - ay;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0 ? Direction.RIGHT : Direction.LEFT;
  }
  return dy >= 0 ? Direction.DOWN : Direction.UP;
}

interface MecanicoAmbient {
  x: number;
  y: number;
  alvoX: number;
  alvoY: number;
  palette: number;
  dir: Direction;
  pausaSeg: number;
  frame: number;
  frameTimer: number;
  estado: 'idle' | 'walk';
}

export interface EstadoAmbientAutocenter {
  waypoints: WaypointLane[];
  segIdx: number;
  segT: number;
  corIdx: number;
  proximaCorEmMs: number;
  mecanicos: [MecanicoAmbient, MecanicoAmbient];
}

export function criarEstadoAmbient(
  layout: OfficeLayout,
  agoraMs: number,
  aleatorio: () => number = Math.random,
): EstadoAmbientAutocenter | null {
  const waypoints = extrairWaypoints(layout.furniture);
  if (waypoints.length < 2) return null;

  const ini0 = centroTile(35, 20);
  const ini1 = centroTile(44, 20);
  const alvo0 = escolherAlvoMecanico(ini0, aleatorio);
  const alvo1 = escolherAlvoMecanico(ini1, aleatorio);

  return {
    waypoints,
    segIdx: 0,
    segT: 0,
    corIdx: Math.floor(aleatorio() * VARIANTES_CARRO.length),
    proximaCorEmMs: agoraMs + intervaloTrocaCorMs(aleatorio),
    mecanicos: [
      {
        x: ini0.x,
        y: ini0.y,
        alvoX: alvo0.x,
        alvoY: alvo0.y,
        palette: 3,
        dir: dirEntre(ini0.x, ini0.y, alvo0.x, alvo0.y),
        pausaSeg: 1 + aleatorio() * 2,
        frame: 0,
        frameTimer: 0,
        estado: 'idle',
      },
      {
        x: ini1.x,
        y: ini1.y,
        alvoX: alvo1.x,
        alvoY: alvo1.y,
        palette: 7,
        dir: dirEntre(ini1.x, ini1.y, alvo1.x, alvo1.y),
        pausaSeg: 0.5,
        frame: 0,
        frameTimer: 0,
        estado: 'walk',
      },
    ],
  };
}

export interface SnapshotCarroAmbient {
  variantId: VarianteCarroId;
  x: number;
  y: number;
  zY: number;
  dir: Direction;
}

export interface SnapshotMecanicoAmbient {
  palette: number;
  x: number;
  y: number;
  dir: Direction;
  frame: number;
  estado: 'idle' | 'walk';
}

export interface SnapshotAmbientAutocenter {
  carro: SnapshotCarroAmbient;
  mecanicos: SnapshotMecanicoAmbient[];
}

function posicaoCarro(estado: EstadoAmbientAutocenter): {
  x: number;
  y: number;
  dir: Direction;
} {
  const wps = estado.waypoints;
  const a = wps[estado.segIdx]!;
  const b = wps[(estado.segIdx + 1) % wps.length]!;
  const ca = centroTile(a.col, a.row);
  const cb = centroTile(b.col, b.row);
  const t = estado.segT;
  return {
    x: ca.x + (cb.x - ca.x) * t,
    y: ca.y + (cb.y - ca.y) * t,
    dir: dirEntre(ca.x, ca.y, cb.x, cb.y),
  };
}

export function snapshotAmbient(estado: EstadoAmbientAutocenter): SnapshotAmbientAutocenter {
  const pos = posicaoCarro(estado);
  const x = pos.x - VEICULO_LARGURA_PX / 2;
  const y = pos.y - VEICULO_ALTURA_PX + TILE_SIZE / 2;
  return {
    carro: {
      variantId: VARIANTES_CARRO[estado.corIdx]!,
      x,
      y,
      zY: y + VEICULO_ALTURA_PX,
      dir: pos.dir,
    },
    mecanicos: estado.mecanicos.map((m) => ({
      palette: m.palette,
      x: m.x,
      y: m.y,
      dir: m.dir,
      frame: m.frame,
      estado: m.estado,
    })),
  };
}

export function tickAmbientAutocenter(
  estado: EstadoAmbientAutocenter,
  dtSeg: number,
  agoraMs: number,
  aleatorio: () => number = Math.random,
): void {
  if (agoraMs >= estado.proximaCorEmMs) {
    estado.corIdx = proximoIndiceCor(estado.corIdx, aleatorio);
    estado.proximaCorEmMs = agoraMs + intervaloTrocaCorMs(aleatorio);
  }

  const wps = estado.waypoints;
  const a = wps[estado.segIdx]!;
  const b = wps[(estado.segIdx + 1) % wps.length]!;
  const ca = centroTile(a.col, a.row);
  const cb = centroTile(b.col, b.row);
  const len = Math.hypot(cb.x - ca.x, cb.y - ca.y);
  const dSeg = (CARRO_VEL_PX_S * dtSeg) / Math.max(len, 1);
  estado.segT += dSeg;
  while (estado.segT >= 1) {
    estado.segT -= 1;
    estado.segIdx = (estado.segIdx + 1) % wps.length;
  }

  for (const m of estado.mecanicos) {
    if (m.pausaSeg > 0) {
      m.pausaSeg -= dtSeg;
      m.estado = 'idle';
      continue;
    }
    const dist = Math.hypot(m.alvoX - m.x, m.alvoY - m.y);
    if (dist < 2) {
      const novo = escolherAlvoMecanico({ x: m.x, y: m.y }, aleatorio);
      m.alvoX = novo.x;
      m.alvoY = novo.y;
      m.pausaSeg = 2 + aleatorio() * 4;
      m.dir = dirEntre(m.x, m.y, m.alvoX, m.alvoY);
      m.estado = 'idle';
      continue;
    }
    m.estado = 'walk';
    m.dir = dirEntre(m.x, m.y, m.alvoX, m.alvoY);
    const step = MECANICO_VEL_PX_S * dtSeg;
    const frac = Math.min(1, step / dist);
    m.x += (m.alvoX - m.x) * frac;
    m.y += (m.alvoY - m.y) * frac;
    m.frameTimer += dtSeg;
    if (m.frameTimer >= MECANICO_FRAME_S) {
      m.frameTimer = 0;
      m.frame = (m.frame + 1) % 4;
    }
  }
}