#!/usr/bin/env node
/**
 * Planta Autocenter V5 (50 × 36) — mesma escala/qualidade do loft SaaS:
 *
 *   Norte:  Recepção & espera (mármore, balcão, bancos, elevadores decorativos)
 *   Boulevard: corredor leste–oeste + saída sul
 *   Oeste:  Vendas (showroom + pneus) e Financeiro (escritório fechado)
 *   Leste:  Oficina grande (elevadores, carros, ferramentas) — bloqueada a clientes
 *   Nicho:  Outros / atendimento geral
 */
const fs = require('node:fs');
const path = require('node:path');

const COLS = 50;
const ROWS = 36;

const WALL = 0;
const MARBLE = 1;
const WOOD = 2;
const CARPET = 3;
const TILE_CHECK = 5;
const TILE_WHITE = 6;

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

// ── Pisos por zona ──────────────────────────────────────────
fillRect(1, 2, 48, 33, MARBLE);

// Recepção (norte, quase largura toda)
fillRect(1, 2, 48, 8, MARBLE);

// Boulevard
fillRect(1, 10, 48, 2, TILE_WHITE);

// Vendas (noroeste studio)
fillRect(1, 13, 22, 10, WOOD);

// Outros (faixa oeste inferior)
fillRect(1, 25, 10, 10, CARPET);

// Financeiro (sudoeste, sala fechada)
fillRect(12, 25, 11, 10, TILE_WHITE);

// Oficina (leste, bloco grande)
fillRect(26, 13, 23, 21, TILE_CHECK);

// ── Perímetro ───────────────────────────────────────────────
fillRect(0, 0, 1, ROWS, WALL);
fillRect(COLS - 1, 0, 1, ROWS, WALL);
fillRect(0, 0, COLS, 2, WALL);
// Entrada/saída no lado do atendimento (oeste da divisória), cols 20–23
fillRect(0, ROWS - 1, 20, 1, WALL);
fillRect(24, ROWS - 1, 26, 1, WALL);

// ── Recepção: parede norte 3D (2 tiles) + divisórias ───────
// Parede sul da recepção (row 9) com portas: espera (5–7), hub (22–26), oficina vista (38–40)
fillRect(1, 9, 4, 1, WALL);
fillRect(8, 9, 14, 1, WALL);
fillRect(27, 9, 11, 1, WALL);
fillRect(41, 9, 8, 1, WALL);

// Elevadores / placas na parede norte da recepção (rows 0–1 já WALL)

// ── Estúdios sul: paredes norte 3D (2 tiles) ────────────────
// Vendas (cols 1–22, rows 11–12) — porta 8–10
fillRect(1, 11, 7, 2, WALL);
fillRect(11, 11, 12, 2, WALL);

// Oficina (cols 26–48, rows 11–12) — porta 36–38 (só visual; clientes não entram)
fillRect(26, 11, 10, 2, WALL);
fillRect(39, 11, 10, 2, WALL);

// Divisória vertical atendimento ↔ oficina (cols 24–25) — para em row 33
fillRect(24, 11, 2, 23, WALL);

// Parede entre Vendas e Financeiro/Outros (row 23)
fillRect(1, 23, 9, 2, WALL);
fillRect(12, 23, 12, 2, WALL); // porta 9–11 entre vendas e sul

// Parede Outros | Financeiro (col 11)
fillRect(11, 25, 1, 10, WALL);
// Porta outros↔financeiro rows 28–29
fillRect(11, 28, 1, 2, TILE_WHITE);

// Parede sul financeiro/outros; abre cols 20–23 pra saída
fillRect(1, 34, 19, 1, WALL);
fillRect(24, 34, 25, 1, WALL);
fillRect(20, 34, 4, 1, MARBLE); // corredor da porta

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

// ============================================================================
// RECEPÇÃO (cols 1–48, rows 2–8) — lobby largo
// ============================================================================
addWall('rec-elev-1', 'AIO_ELEVATOR', 3, 0);
addWall('rec-paint', 'AIO_PAINTING_0', 12, 0);
addWall('rec-sign', 'AIO_WHITEBOARD', 22, 0);
addWall('rec-elev-2', 'AIO_ELEVATOR', 44, 0);
addWall('rec-win', 'AIO_WINDOW', 32, 0);

addFloor('rec-palm-1', 'AIO_PLANT_PALM', 2, 2);
addFloor('rec-palm-2', 'AIO_PLANT_FICUS', 46, 2);
addFloor('rec-desk-main', 'AIO_RECEPTION_DESK', 22, 5);
addFloor('post-rec', 'AIO_CHAIR_BACK_BLACK', 23, 4);

// Espera esquerda
addFloor('seat-rec-1', 'AIO_CHAIR_FRONT_BLACK', 5, 6);
addFloor('seat-rec-2', 'AIO_CHAIR_FRONT_BLACK', 7, 6);
addFloor('seat-rec-3', 'AIO_CHAIR_FRONT_BLACK', 9, 6);
addFloor('rec-bench-1', 'AIO_BENCH', 5, 4);
addFloor('rec-table-1', 'AIO_COFFEE_TABLE', 7, 4);

// Espera direita
addFloor('seat-rec-4', 'AIO_CHAIR_FRONT_BLACK', 36, 6);
addFloor('seat-rec-5', 'AIO_CHAIR_FRONT_BLACK', 38, 6);
addFloor('seat-rec-6', 'AIO_CHAIR_FRONT_BLACK', 40, 6);
addFloor('rec-bench-2', 'AIO_BENCH', 36, 4);
addFloor('rec-cooler', 'AIO_WATER_COOLER', 42, 4);

addFloor('rec-plant-m', 'AIO_PLANT_MONSTERA', 15, 7);
addFloor('rec-plant-f', 'AIO_PLANT_FERN', 30, 7);

// ============================================================================
// VENDAS / SHOWROOM (cols 1–22, rows 13–22)
// ============================================================================
addWall('vnd-wb', 'AIO_WHITEBOARD', 2, 11);
addWall('vnd-win', 'AIO_WINDOW', 14, 11);
addWall('vnd-poster', 'AIO_POSTER_ROCKET', 20, 11);
addWall('vnd-clock', 'AIO_CLOCK', 21, 11);

// Expositores de pneu nas laterais
addFloor('vnd-tire-1', 'AC_TIRE_STACK', 2, 14);
addFloor('vnd-tire-2', 'AC_TIRE_STACK', 2, 17);
addFloor('vnd-tire-3', 'AC_TIRE_STACK', 2, 20);
addFloor('vnd-shelf', 'AIO_BOOKSHELF_0', 21, 14);
addFloor('vnd-filing', 'AIO_FILING_CABINET', 21, 17);

// Balcão central: atendente no meio, clientes na frente
addFloor('post-vnd', 'AIO_DESK_WOOD_0', 10, 16);
addFloor('seat-vnd-1', 'AIO_CHAIR_BACK_BLUE', 10, 17);
addFloor('desk-vnd-2', 'AIO_DESK_WOOD_1', 14, 16);
addFloor('seat-vnd-2', 'AIO_CHAIR_BACK_BLACK', 14, 17);
addFloor('desk-vnd-3', 'AIO_DESK_WHITE_0', 6, 16);
addFloor('seat-vnd-3', 'AIO_CHAIR_BACK_BLUE', 6, 17);

addFloor('vnd-lamp', 'AIO_FLOOR_LAMP', 21, 21);
addFloor('vnd-plant', 'AIO_PLANT_BONSAI', 4, 21);

// ============================================================================
// OUTROS (cols 1–10, rows 25–33)
// ============================================================================
addWall('out-wb', 'AIO_WHITEBOARD', 2, 23);
addFloor('out-shelf', 'AIO_BOOKSHELF_1', 1, 26);
addFloor('desk-out-1', 'AIO_DESK_WOOD_0', 3, 27);
addFloor('seat-out-1', 'AIO_CHAIR_BACK_BLACK', 3, 28);
addFloor('desk-out-2', 'AIO_DESK_WOOD_1', 6, 27);
addFloor('seat-out-2', 'AIO_CHAIR_BACK_GREEN', 6, 28);
addFloor('desk-out-3', 'AIO_DESK_WOOD_2', 3, 31);
addFloor('seat-out-3', 'AIO_CHAIR_BACK_BLACK', 3, 32);
addFloor('out-plant', 'AIO_PLANT_SUCCULENT', 9, 32);

// ============================================================================
// FINANCEIRO (cols 12–22, rows 25–33) — escritório fechado
// ============================================================================
addWall('fin-wb', 'AIO_WHITEBOARD', 13, 23);
addWall('fin-win', 'AIO_WINDOW', 18, 23);
addWall('fin-paint', 'AIO_PAINTING_1', 21, 23);
addFloor('fin-shelf', 'AIO_BOOKSHELF_0', 12, 26);
addFloor('post-fin', 'AIO_DESK_DARK_0', 15, 28);
addFloor('seat-fin-1', 'AIO_CHAIR_BACK_GREEN', 15, 29);
addFloor('desk-fin-2', 'AIO_DESK_DARK_0', 18, 28);
addFloor('seat-fin-2', 'AIO_CHAIR_BACK_BLACK', 18, 29);
addFloor('desk-fin-3', 'AIO_DESK_WOOD_2', 15, 31);
addFloor('seat-fin-3', 'AIO_CHAIR_BACK_RED', 15, 32);
addFloor('fin-filing', 'AIO_FILING_CABINET', 21, 27);
addFloor('fin-lamp', 'AIO_FLOOR_LAMP', 21, 32);
addFloor('fin-plant', 'AIO_PLANT_FERN', 12, 32);

// ============================================================================
// OFICINA (cols 26–48, rows 13–33) — área grande
// ============================================================================
addWall('ofc-wb', 'AIO_WHITEBOARD', 27, 11);
addWall('ofc-win-1', 'AIO_WINDOW', 34, 11);
addWall('ofc-win-2', 'AIO_WINDOW', 42, 11);
addWall('ofc-poster', 'AIO_POSTER_SHIP', 46, 11);
addWall('ofc-clock', 'AIO_CLOCK', 47, 11);

addWall('ofc-lift-1', 'AC_LIFT_STATIC', 28, 13);
addWall('ofc-lift-2', 'AC_LIFT_STATIC', 42, 13);

addFloor('ofc-tire-a', 'AC_TIRE_STACK', 32, 15);
addFloor('ofc-tire-b', 'AC_TIRE_STACK', 34, 15);
addFloor('ofc-tire-c', 'AC_TIRE_STACK', 46, 15);
addFloor('ofc-tire-d', 'AC_TIRE_STACK', 46, 18);

addFloor('ofc-tool-1', 'AC_TOOL_BENCH', 28, 18);
addFloor('ofc-tool-2', 'AIO_COUNTER_DRAWERS', 30, 18);
addFloor('ofc-tool-3', 'AIO_COUNTER_PLAIN', 32, 18);
addFloor('ofc-printer', 'AIO_PRINTER', 46, 21);
addFloor('ofc-filing', 'AIO_FILING_CABINET', 46, 24);
addFloor('ofc-crates', 'ASSET_135', 46, 27);

addFloor('ofc-car-1', 'AC_CAR_SIDE', 34, 20);
addFloor('ofc-car-2', 'AC_CAR_SIDE_BLUE', 34, 26);
addFloor('ofc-car-3', 'AC_CAR_SIDE_GREEN', 38, 23);

addFloor('ofc-lamp-1', 'AIO_FLOOR_LAMP', 27, 32);
addFloor('ofc-lamp-2', 'AIO_FLOOR_LAMP', 47, 32);
addFloor('ofc-plant', 'AIO_PLANT_MONSTERA', 27, 15);

// Lane do carro ambient (dentro da oficina)
addAnchor('lane-wp-1', 30, 30);
addAnchor('lane-wp-2', 36, 30);
addAnchor('lane-wp-3', 42, 30);
addAnchor('lane-wp-4', 42, 22);
addAnchor('lane-wp-5', 36, 22);

// Saída / entrada sul (lado atendimento, fora da oficina)
addAnchor('door-exit', 21, 34);
addFloor('exit-plant-1', 'AIO_PLANT_FLOWER', 19, 33);
addFloor('exit-plant-2', 'AIO_PLANT_FLOWER', 22, 33);

const layout = {
  version: 5,
  cols: COLS,
  rows: ROWS,
  tiles,
  tileColors,
  furniture,
};

const outPath = path.join(__dirname, '..', 'web', 'public', 'assets', 'autocenter-layout.json');
fs.writeFileSync(outPath, JSON.stringify(layout, null, 2));
console.log(`Saved Autocenter V5 (${COLS}×${ROWS}, ${furniture.length} props) → ${outPath}`);
