#!/usr/bin/env node
/**
 * Planta Autocenter V7 (50 × 36).
 * A galeria liga Recepção, Vendas e Peças ao corredor sul. As soleiras
 * sinalizam a transição do atendimento para as duas alas da Oficina.
 */
const fs = require('node:fs');
const path = require('node:path');

const COLS = 50;
const ROWS = 36;
const VERSION = 7;

const WALL = 0;
const MARBLE = 1;
const WOOD = 2;
const CARPET = 3;
const CORRIDOR = 4;
const TILE_CHECK = 5;
const TILE_WHITE = 6;
const CONCRETE = 7;

const BLUE_CARPET = { h: 213, s: 32, b: -28, c: 0 };
const GREY_CORRIDOR = { h: 204, s: 8, b: 20, c: 0 };
const GREY_CONCRETE = { h: 205, s: 7, b: 2, c: 0 };
const SERVICE_PAD = { h: 216, s: 12, b: -9, c: 0 };
const LIFT_BLUE = { h: 219, s: 44, b: -55, c: 12, colorize: true };
const TOOLBOX_RED = { h: 4, s: 62, b: -45, c: 15, colorize: true };
const RACK_STEEL = { h: 214, s: 10, b: -33, c: 10, colorize: true };

const assetsDir = path.join(__dirname, '..', 'web', 'public', 'assets');
const catalog = new Map();
for (const file of ['office-sprites-bundle.json', 'autocenter-sprites-addon.json']) {
  const bundle = JSON.parse(fs.readFileSync(path.join(assetsDir, file), 'utf8'));
  for (const entry of bundle.catalog) catalog.set(entry.id, entry);
}

const tiles = new Array(COLS * ROWS).fill(CORRIDOR);
const tileColors = new Array(COLS * ROWS).fill(GREY_CORRIDOR);
const furniture = [];

function fillRect(c0, r0, w, h, type, color = null) {
  for (let r = r0; r < r0 + h; r++) {
    for (let c = c0; c < c0 + w; c++) {
      const index = r * COLS + c;
      tiles[index] = type;
      tileColors[index] = color;
    }
  }
}

function addFloor(uid, type, col, floorRow, color) {
  const entry = catalog.get(type);
  if (!entry) throw new Error(`Sprite ausente: ${type} (${uid})`);
  furniture.push({ uid, type, col, row: floorRow - (entry.backgroundTiles ?? 0), color });
}

function addWall(uid, type, col, row) {
  if (!catalog.has(type)) throw new Error(`Sprite ausente: ${type} (${uid})`);
  furniture.push({ uid, type, col, row });
}

function addAnchor(uid, col, row) {
  furniture.push({ uid, type: 'ANCHOR_VOID', col, row });
}

// Pisos das salas e alas. As duas alas da oficina também incluem as soleiras.
fillRect(1, 2, 18, 7, CARPET, BLUE_CARPET);
fillRect(20, 2, 12, 7, WOOD);
fillRect(33, 2, 16, 7, TILE_CHECK);
fillRect(1, 10, 18, 2, MARBLE);
fillRect(1, 12, 21, 11, TILE_WHITE);
fillRect(28, 12, 21, 23, CONCRETE, GREY_CONCRETE);
fillRect(1, 23, 21, 12, CONCRETE, GREY_CONCRETE);
fillRect(10, 23, 3, 2, TILE_WHITE);

// Perímetro. A abertura sul de quatro tiles encontra a alameda do cenário.
fillRect(0, 0, 50, 2, WALL);
fillRect(0, 0, 1, 36, WALL);
fillRect(49, 0, 1, 36, WALL);
fillRect(0, 35, 23, 1, WALL);
fillRect(27, 35, 23, 1, WALL);

// Divisórias do atendimento norte e portas para a galeria.
fillRect(19, 0, 1, 10, WALL);
fillRect(32, 0, 1, 10, WALL);
fillRect(1, 9, 4, 1, WALL);
fillRect(8, 9, 16, 1, WALL);
fillRect(28, 9, 11, 1, WALL);
fillRect(42, 9, 7, 1, WALL);
fillRect(5, 9, 3, 1, CARPET, BLUE_CARPET);
fillRect(24, 9, 4, 1, WOOD);
fillRect(39, 9, 3, 1, TILE_CHECK);

// Paredes norte de dois tiles. As aberturas ficam nos alinhamentos das passagens.
fillRect(1, 12, 9, 2, WALL);
fillRect(13, 12, 9, 2, WALL);
fillRect(28, 12, 10, 2, WALL);
fillRect(41, 12, 8, 2, WALL);
fillRect(1, 23, 9, 2, WALL);
fillRect(13, 23, 9, 2, WALL);

// Corredor principal nos cols 23–26. O Financeiro tem acesso lateral público.
for (const col of [22, 27]) {
  fillRect(col, 12, 1, 6, WALL);
  fillRect(col, 20, 1, 9, WALL);
  fillRect(col, 31, 1, 4, WALL);
}
fillRect(22, 29, 1, 2, CONCRETE, GREY_CONCRETE);
fillRect(27, 18, 1, 2, CONCRETE, GREY_CONCRETE);
fillRect(27, 29, 1, 2, CONCRETE, GREY_CONCRETE);
addAnchor('door-exit', 25, 34);

// Recepção — balcão à esquerda e espera agrupada em torno de mesas baixas.
addWall('rec-elev-1', 'AIO_ELEVATOR', 2, 0);
addWall('rec-paint', 'AIO_PAINTING_0', 8, 0);
addWall('rec-elev-2', 'AIO_ELEVATOR', 11, 0);
addFloor('rec-palm', 'AIO_PLANT_PALM', 1, 2);
addFloor('rec-main-desk', 'AIO_RECEPTION_DESK', 6, 5);
addAnchor('post-rec', 7, 3);
addFloor('seat-rec-1', 'AIO_CAFE_CHAIR_RIGHT', 2, 4);
addFloor('seat-rec-2', 'AIO_CAFE_CHAIR_RIGHT', 2, 7);
addFloor('seat-rec-3', 'AIO_SOFA_DOWN', 14, 3);
addFloor('seat-rec-4', 'AIO_ARMCHAIR_LEFT', 17, 6);
addFloor('seat-rec-5', 'AIO_ARMCHAIR_LEFT', 17, 8);
addFloor('seat-rec-6', 'AIO_CHAIR_BACK_BLUE', 7, 6);
addFloor('seat-rec-7', 'AIO_CAFE_CHAIR_RIGHT', 12, 6);
addFloor('rec-table-w', 'AIO_CAFE_TABLE', 3, 6);
addFloor('rec-table', 'AIO_COFFEE_TABLE', 14, 6);
addFloor('rec-plant-sofa', 'AIO_PLANT_MONSTERA', 13, 3);
addFloor('rec-plant-lounge', 'AIO_PLANT_FERN', 18, 8);
addFloor('rec-plant-n', 'AIO_PLANT_FICUS', 18, 3);
addFloor('rec-plant-s', 'AIO_PLANT_FERN', 1, 8);
addFloor('hall-plant-w', 'AIO_PLANT_FICUS', 1, 11);
addFloor('hall-plant-mid', 'AIO_PLANT_FICUS', 14, 11);
addFloor('hall-plant-rec', 'AIO_PLANT_MONSTERA', 18, 11);
addFloor('hall-plant-vnd', 'AIO_PLANT_MONSTERA', 31, 11);

// Vendas — balcão no meio, equipamentos na parede e atendimento voltado para a galeria.
addWall('vnd-clock', 'AIO_CLOCK', 27, 0);
addFloor('vnd-plant-n', 'AIO_PLANT_FICUS', 20, 2);
addFloor('vnd-filing-1', 'AIO_FILING_CABINET', 22, 2);
addFloor('vnd-filing-2', 'AIO_FILING_CABINET', 23, 2);
addFloor('vnd-cooler', 'AIO_WATER_COOLER', 24, 2);
addFloor('vnd-shelf-1', 'AIO_BOOKSHELF_0', 28, 2);
addFloor('vnd-shelf-2', 'AIO_BOOKSHELF_1', 30, 2);
addFloor('vnd-binders', 'AIO_BINDER_SHELF', 25, 2);
addFloor('vnd-desk', 'AIO_DESK_WOOD_0', 24, 5);
addFloor('vnd-counter-1', 'AIO_COUNTER_DRAWERS', 26, 5);
addFloor('vnd-counter-2', 'AIO_COUNTER_PLAIN', 27, 5);
addFloor('vnd-printer', 'AIO_PRINTER', 28, 5);
addAnchor('post-vnd', 25, 3);
addFloor('seat-vnd-1', 'AIO_CHAIR_BACK_BLUE', 24, 6);
addFloor('seat-vnd-2', 'AIO_CHAIR_BACK_BLACK', 26, 6);
addFloor('seat-vnd-3', 'AIO_SOFA_DOWN', 20, 6);
addFloor('vnd-side-counter', 'AIO_COUNTER_DRAWERS', 31, 6);
addFloor('vnd-side-supplies', 'AIO_COUNTER_PLAIN', 31, 8);
addFloor('vnd-plant-s', 'AIO_PLANT_BONSAI', 20, 8);

// Peças — extensão de Vendas com entrada própria, expositores e um corredor entre as prateleiras.
addWall('pcs-shelf-wall-w', 'AIO_SHELF_WALL', 37, 0);
addWall('pcs-shelf-wall-e', 'AIO_SHELF_WALL', 42, 0);
addFloor('pcs-shelf-1', 'AIO_BOOKSHELF_1', 35, 3);
addFloor('pcs-counter', 'AIO_COUNTER_DRAWERS', 39, 3);
addFloor('pcs-display', 'ASSET_136', 40, 3);
addFloor('pcs-shelf-2', 'AIO_BOOKSHELF_0', 44, 3);
addFloor('pcs-shelf-3', 'ASSET_18', 35, 6);
addFloor('pcs-shelf-4', 'ASSET_18', 44, 6);
addFloor('pcs-crates', 'ASSET_139', 46, 6);
addFloor('pcs-crates-w', 'ASSET_135', 37, 6);
addFloor('pcs-rack-w', 'ASSET_24', 33, 10, RACK_STEEL);
addFloor('pcs-rack-e', 'ASSET_24', 45, 10, RACK_STEEL);
for (const [i, [col, row]] of [
  [33, 3], [33, 5], [33, 7], [47, 3], [48, 3], [48, 6], [48, 8],
  [35, 10], [36, 10], [44, 10], [47, 10], [48, 10],
].entries()) {
  addFloor(`pcs-tires-${i + 1}`, 'AC_TIRE_STACK', col, row);
}

// Financeiro — a bancada de arquivo enquadra quatro estações e uma ilha de impressão.
addWall('fin-board', 'AIO_WHITEBOARD', 2, 12);
addWall('fin-poster', 'ASSET_118', 15, 12);
addWall('fin-clock', 'AIO_CLOCK', 20, 12);
for (const col of [1, 2, 3, 4, 7, 13, 14]) {
  addFloor(`fin-filing-${col}`, 'AIO_FILING_CABINET', col, 14);
}
addFloor('fin-binders', 'AIO_BINDER_SHELF', 8, 14);
addFloor('fin-shelf', 'AIO_BINDER_SHELF', 17, 14);
addFloor('fin-print-counter', 'AIO_COUNTER_DRAWERS', 18, 14);
addFloor('fin-printer', 'AIO_PRINTER', 19, 14);
addFloor('fin-cooler', 'AIO_WATER_COOLER', 21, 14);
addFloor('fin-desk-1', 'AIO_DESK_WOOD_0', 5, 17);
addFloor('fin-desk-side-1', 'AIO_COUNTER_DRAWERS', 7, 17);
addFloor('fin-desk-2', 'AIO_DESK_WOOD_1', 15, 17);
addFloor('fin-desk-side-2', 'AIO_COUNTER_DRAWERS', 17, 17);
addFloor('fin-desk-3', 'AIO_DESK_WOOD_2', 2, 20);
addFloor('fin-desk-side-3', 'AIO_COUNTER_PLAIN', 4, 20);
addFloor('fin-desk-4', 'AIO_DESK_WOOD_0', 9, 20);
addFloor('fin-bin', 'AIO_TRASH_BIN', 6, 20);
addAnchor('post-fin', 6, 15);
addFloor('seat-fin-1', 'AIO_CHAIR_BACK_GREEN', 5, 18);
addFloor('seat-fin-2', 'AIO_CHAIR_BACK_BLACK', 15, 18);
addFloor('seat-fin-3', 'AIO_CHAIR_BACK_RED', 2, 21);
addFloor('seat-fin-4', 'AIO_CHAIR_BACK_BLUE', 9, 21);
addFloor('fin-plant-w', 'AIO_PLANT_FERN', 1, 22);
addFloor('fin-plant-e', 'AIO_PLANT_FICUS', 12, 22);
addFloor('out-desk', 'AIO_DESK_WOOD_1', 18, 20);
addFloor('seat-out-1', 'AIO_CHAIR_BACK_BLACK', 18, 21);
addFloor('seat-out-2', 'AIO_CHAIR_BACK_BLUE', 19, 21);
addFloor('out-filing', 'AIO_FILING_CABINET', 21, 20);
addFloor('out-shelf', 'AIO_BINDER_SHELF', 20, 22);

// Oficina — bancadas ao longo das paredes e veículos sobre as áreas de serviço.
addWall('ofc-west-poster', 'AIO_POSTER_SHIP', 7, 23);
addWall('ofc-west-board', 'AIO_WHITEBOARD', 16, 23);
addFloor('ofc-west-tires-w', 'AC_TIRE_STACK', 1, 25);
addFloor('ofc-west-tires-spare', 'AC_TIRE_STACK', 2, 25);
addFloor('ofc-west-filing', 'AIO_FILING_CABINET', 3, 25);
addFloor('ofc-west-tool-1', 'AC_TOOL_BENCH', 4, 25);
addFloor('ofc-west-cabinet', 'AIO_COUNTER_DRAWERS', 6, 25, TOOLBOX_RED);
addFloor('ofc-west-crates', 'ASSET_135', 8, 25);
addFloor('ofc-west-drawers', 'AIO_COUNTER_DRAWERS', 13, 25, TOOLBOX_RED);
addFloor('ofc-west-tool-2', 'AC_TOOL_BENCH', 14, 25);
addFloor('ofc-west-tires-e', 'AC_TIRE_STACK', 17, 25);
addFloor('ofc-west-shelf', 'ASSET_24', 20, 25);
addFloor('ofc-west-tool-3', 'AC_TOOL_BENCH', 12, 32);
addFloor('ofc-west-cart', 'AIO_COUNTER_DRAWERS', 14, 32, TOOLBOX_RED);
addFloor('ofc-west-tool-4', 'AC_TOOL_BENCH', 19, 34);
addFloor('ofc-west-cabinet-s', 'AIO_COUNTER_DRAWERS', 18, 34, TOOLBOX_RED);
addFloor('ofc-west-tires-s', 'AC_TIRE_STACK', 2, 33);
addFloor('ofc-west-crates-s', 'ASSET_136', 3, 33);

addWall('ofc-east-board', 'AIO_WHITEBOARD', 29, 12);
addWall('ofc-east-clock', 'AIO_CLOCK', 44, 12);
addWall('ofc-east-window', 'AIO_WINDOW', 46, 12);
addFloor('ofc-east-filing', 'AIO_FILING_CABINET', 28, 14);
addFloor('ofc-east-tool-1', 'AC_TOOL_BENCH', 30, 14);
addFloor('ofc-east-cabinet', 'AIO_COUNTER_DRAWERS', 32, 14, TOOLBOX_RED);
addFloor('ofc-east-crates-n', 'ASSET_135', 33, 14);
addFloor('ofc-east-cabinet-n', 'AIO_COUNTER_DRAWERS', 42, 14, TOOLBOX_RED);
addFloor('ofc-east-tool-2', 'AC_TOOL_BENCH', 43, 14);
addFloor('ofc-east-drawers', 'AIO_COUNTER_DRAWERS', 45, 14, TOOLBOX_RED);
addFloor('ofc-east-tires-n1', 'AC_TIRE_STACK', 47, 14);
addFloor('ofc-east-tires-n2', 'AC_TIRE_STACK', 48, 14);
addFloor('ofc-east-cabinet-w', 'AIO_COUNTER_DRAWERS', 28, 22, TOOLBOX_RED);
addFloor('ofc-east-tires-w1', 'AC_TIRE_STACK', 28, 23);
addFloor('ofc-east-tires-w2', 'AC_TIRE_STACK', 29, 23);
addFloor('ofc-east-tires-e', 'AC_TIRE_STACK', 48, 23);
addFloor('ofc-east-cabinet-e', 'AIO_COUNTER_DRAWERS', 46, 26, TOOLBOX_RED);
addFloor('ofc-east-tool-3', 'AC_TOOL_BENCH', 47, 26);
addFloor('ofc-east-crates-e', 'ASSET_135', 48, 30);
addFloor('ofc-east-tool-4', 'AC_TOOL_BENCH', 36, 30);
addFloor('ofc-east-cart', 'AIO_COUNTER_DRAWERS', 35, 30, TOOLBOX_RED);
addFloor('ofc-east-tires-s1', 'AC_TIRE_STACK', 28, 33);
addFloor('ofc-east-tool-5', 'AC_TOOL_BENCH', 31, 34);
addFloor('ofc-east-tires-s2', 'AC_TIRE_STACK', 36, 33);
addFloor('ofc-east-tires-s3', 'AC_TIRE_STACK', 39, 33);
addFloor('ofc-east-tires-s4', 'AC_TIRE_STACK', 40, 33);
addFloor('ofc-east-tool-6', 'AC_TOOL_BENCH', 44, 34);
addFloor('ofc-east-bin', 'AIO_TRASH_BIN', 46, 34);
addFloor('ofc-east-tires-s5', 'AC_TIRE_STACK', 48, 33);

for (const [id, col, row, car] of [
  ['west-1', 2, 27, 'AC_CAR_SIDE_BLUE'],
  ['west-2', 8, 27, 'AC_CAR_SIDE_GREEN'],
  ['west-3', 15, 27, 'AC_CAR_SIDE_SILVER'],
  ['east-1', 30, 15, 'AC_CAR_SIDE_BLACK'],
  ['east-2', 42, 15, 'AC_CAR_SIDE_YELLOW'],
  ['east-3', 30, 27, 'AC_CAR_SIDE'],
  ['east-4', 42, 27, 'AC_CAR_SIDE_BLUE'],
]) {
  fillRect(col, row, 5, 4, CONCRETE, SERVICE_PAD);
  addFloor(`ofc-lift-${id}`, 'AC_LIFT_STATIC', col + 2, row + 1, LIFT_BLUE);
  addFloor(`ofc-car-${id}`, car, col + 1, row + 2);
  // Os montantes usam a divisória estreita existente com cor de aço.
  addFloor(`ofc-lift-post-w-${id}`, 'AIO_GLASS_PARTITION_V', col, row + 2, LIFT_BLUE);
  addFloor(`ofc-lift-post-e-${id}`, 'AIO_GLASS_PARTITION_V', col + 4, row + 2, LIFT_BLUE);
}

// Pista em circuito no vão da oficina leste. Cabe um carro de 3×2 tiles.
addAnchor('lane-wp-1', 32, 22);
addAnchor('lane-wp-2', 44, 22);
addAnchor('lane-wp-3', 44, 25);
addAnchor('lane-wp-4', 32, 25);

const layout = { version: VERSION, cols: COLS, rows: ROWS, tiles, tileColors, furniture };
const outPath = path.join(assetsDir, 'autocenter-layout.json');
fs.writeFileSync(outPath, JSON.stringify(layout));
console.log(`Saved Autocenter V${VERSION} (${COLS}×${ROWS}, ${furniture.length} props) → ${outPath}`);
