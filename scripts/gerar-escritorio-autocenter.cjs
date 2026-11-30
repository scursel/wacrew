#!/usr/bin/env node
/**
 * Planta Autocenter V4 (50 × 36): recepção, vendas, financeiro, outros, oficina bloqueada, saída.
 */
const fs = require('node:fs');
const path = require('node:path');

const COLS = 50;
const ROWS = 36;

const VOID = 8;
const WALL = 0;
const MARBLE = 1;
const WOOD = 2;
const TILE_CHECK = 5;

const ANCHOR = 'ANCHOR_VOID';

const bundlePath = path.join(__dirname, '..', 'web', 'public', 'assets', 'office-sprites-bundle.json');
const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
const bgRowsByType = new Map();
for (const entry of bundle.catalog) {
  bgRowsByType.set(entry.id, entry.backgroundTiles || 0);
}

const tiles = new Array(COLS * ROWS).fill(MARBLE);
const tileColors = new Array(COLS * ROWS).fill(null);

function setTile(c, r, t, color = null) {
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
  tiles[r * COLS + c] = t;
  tileColors[r * COLS + c] = color;
}

function fillRect(c0, r0, w, h, t, color = null) {
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      setTile(c, r, t, color);
    }
  }
}

// Perímetro + divisória atendimento (cols 1–30) vs oficina (31–48)
fillRect(1, 2, 48, 33, MARBLE);
fillRect(1, 2, 30, 8, TILE_CHECK);
fillRect(1, 11, 30, 23, WOOD);
// Oficina: piso interno; selagem final em rebuildFromLayout (blockedTiles)
fillRect(32, 11, 17, 22, TILE_CHECK);
fillRect(31, 10, 18, 1, WALL);
fillRect(31, 33, 18, 1, WALL);
fillRect(31, 10, 1, 24, WALL);
fillRect(48, 10, 1, 24, WALL);

fillRect(0, 0, 1, ROWS, WALL);
fillRect(COLS - 1, 0, 1, ROWS, WALL);
fillRect(0, 0, COLS, 2, WALL);
fillRect(0, ROWS - 1, 22, 1, WALL);
fillRect(28, ROWS - 1, 22, 1, WALL); // saída cols 22–27 row 35

fillRect(30, 2, 1, 32, WALL); // divisória atendimento ↔ oficina (sem ponte walkable)

const furniture = [];
function addFloor(uid, type, col, floorRow) {
  const bg = bgRowsByType.get(type) || 0;
  furniture.push({ uid, type, col, row: floorRow - bg });
}
function addWall(uid, type, col, wallTopRow) {
  furniture.push({ uid, type, col, row: wallTopRow });
}
function addAnchor(uid, col, row) {
  furniture.push({ uid, type: ANCHOR, col, row });
}

// === Recepção (cols 1–15, rows 2–9) ===
addWall('rec-sign', 'AIO_WHITEBOARD', 2, 2);
addFloor('rec-desk-main', 'AIO_RECEPTION_DESK', 8, 6);
addFloor('post-rec', 'AIO_CHAIR_BACK_BLACK', 8, 5);
for (let i = 1; i <= 4; i++) {
  addFloor(`seat-rec-${i}`, 'AIO_CHAIR_FRONT_BLACK', 2 + i * 2, 7);
}
addFloor('rec-bench', 'AIO_BENCH', 13, 7);

// === Vendas (cols 16–29, rows 11–19) ===
addWall('vnd-wb', 'AIO_WHITEBOARD', 17, 11);
addFloor('post-vnd', 'AIO_DESK_WOOD_0', 18, 14);
addFloor('seat-vnd-1', 'AIO_CHAIR_BACK_BLUE', 18, 15);
addFloor('desk-vnd-2', 'AIO_DESK_WOOD_1', 22, 14);
addFloor('seat-vnd-2', 'AIO_CHAIR_BACK_BLACK', 22, 15);
addFloor('desk-vnd-3', 'AIO_DESK_WHITE_0', 26, 14);
addFloor('seat-vnd-3', 'AIO_CHAIR_BACK_BLUE', 26, 15);

// === Financeiro (cols 16–29, rows 21–29) ===
addWall('fin-wb', 'AIO_WHITEBOARD', 17, 21);
addFloor('post-fin', 'AIO_DESK_DARK_0', 18, 24);
addFloor('seat-fin-1', 'AIO_CHAIR_BACK_GREEN', 18, 25);
addFloor('desk-fin-2', 'AIO_DESK_DARK_0', 22, 24);
addFloor('seat-fin-2', 'AIO_CHAIR_BACK_BLACK', 22, 25);
addFloor('desk-fin-3', 'AIO_DESK_WOOD_2', 26, 24);
addFloor('seat-fin-3', 'AIO_CHAIR_BACK_RED', 26, 25);

// === Outros (cols 1–15, rows 11–29) ===
addWall('out-wb', 'AIO_WHITEBOARD', 2, 11);
for (let i = 1; i <= 3; i++) {
  addFloor(`desk-out-${i}`, 'AIO_DESK_WOOD_0', 3, 14 + i * 4);
  addFloor(`seat-out-${i}`, 'AIO_CHAIR_BACK_BLACK', 3, 15 + i * 4);
}

// Saída — tile walkable, âncora sem bloqueio (tipo desconhecido)
addAnchor('door-exit', 24, 34);

// === Oficina (cols 31–48) — props decorativos; caminhada bloqueada pelo chão WALL acima ===
addWall('ofc-wb', 'AIO_WHITEBOARD', 32, 10);
addWall('ofc-lift-1', 'AC_LIFT_STATIC', 33, 11);
addWall('ofc-lift-2', 'AC_LIFT_STATIC', 45, 11);
addFloor('ofc-tire-1', 'AC_TIRE_STACK', 37, 14);
addFloor('ofc-tire-2', 'AC_TIRE_STACK', 43, 14);
addFloor('ofc-printer', 'AIO_PRINTER', 40, 16);
addFloor('ofc-filing', 'AIO_FILING_CABINET', 44, 16);
addFloor('ofc-tool-1', 'AC_TOOL_BENCH', 35, 20);
addFloor('ofc-tool-2', 'AIO_COUNTER_DRAWERS', 41, 20);
addFloor('ofc-crates', 'ASSET_135', 46, 20);
addFloor('ofc-car-bay', 'AC_CAR_SIDE', 38, 28);
addAnchor('lane-wp-1', 36, 28);
addAnchor('lane-wp-2', 40, 30);
addAnchor('lane-wp-3', 44, 28);

const layout = {
  version: 4,
  cols: COLS,
  rows: ROWS,
  tiles,
  tileColors,
  furniture,
};

const outPath = path.join(__dirname, '..', 'web', 'public', 'assets', 'autocenter-layout.json');
fs.writeFileSync(outPath, JSON.stringify(layout, null, 2));
console.log('Saved Autocenter V4 layout to', outPath);