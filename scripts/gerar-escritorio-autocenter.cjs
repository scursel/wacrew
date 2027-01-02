#!/usr/bin/env node
/**
 * Planta Autocenter V11 (50 × 36).
 * Recepção ampla com duas salas de espera simétricas em torno do balcão
 * central; Vendas e Peças numa sala única com balcão comprido de
 * atendimento (nove cadeiras); Financeiro com dois balcões contínuos
 * (oito cadeiras cada) e as estações dos atendentes atrás do balcão norte.
 * Quem está em atendimento fica no balcão da sua sala; os demais esperam
 * na recepção. A galeria de mármore liga as três portas ao corredor sul.
 * As soleiras sinalizam a transição do atendimento para as duas alas da
 * Oficina.
 */
const fs = require('node:fs');
const path = require('node:path');

const COLS = 50;
const ROWS = 36;
const VERSION = 11;

const WALL = 0;
const MARBLE = 1;
const WOOD = 2;
const CARPET = 3;
const CORRIDOR = 4;
const TILE_CHECK = 5;
const TILE_WHITE = 6;
const CONCRETE = 7;

const BLUE_CARPET = { h: 201, s: 34, b: -25, c: 0 };
const GREY_CORRIDOR = { h: 195, s: 12, b: 58, c: 0 };
const GREY_CONCRETE = { h: 207, s: 15, b: -11, c: 0 };
const SERVICE_PAD = { h: 213, s: 23, b: -31, c: 0 };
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
fillRect(1, 2, 24, 7, CARPET, BLUE_CARPET);
fillRect(26, 2, 23, 7, WOOD);
fillRect(1, 10, 48, 2, MARBLE);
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

// Divisória entre a recepção e a sala única de vendas e peças, com uma
// porta em cada sala para a galeria.
fillRect(25, 0, 1, 10, WALL);
fillRect(1, 9, 10, 1, WALL);
fillRect(11, 9, 3, 1, CARPET, BLUE_CARPET);
fillRect(14, 9, 11, 1, WALL);
fillRect(26, 9, 10, 1, WALL);
fillRect(36, 9, 3, 1, WOOD);
fillRect(39, 9, 10, 1, WALL);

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

// Recepção — balcão central no eixo da porta, com duas salas de espera
// simétricas (sofá, mesa de centro e poltrona) e uma fileira de espera
// ao sul. Plantas emolduram a entrada.
addWall('rec-elev-1', 'AIO_ELEVATOR', 2, 0);
addWall('rec-window-w', 'AIO_WINDOW', 5, 0);
addWall('rec-window-e', 'AIO_WINDOW', 18, 0);
addWall('rec-elev-2', 'AIO_ELEVATOR', 22, 0);
addFloor('rec-palm', 'AIO_PLANT_PALM', 1, 2);
addFloor('rec-ficus', 'AIO_PLANT_FICUS', 24, 2);
addFloor('rec-lamp-w', 'AIO_FLOOR_LAMP', 6, 3);
addFloor('rec-lamp-e', 'AIO_FLOOR_LAMP', 18, 3);
addFloor('rec-coffee', 'AIO_COFFEE_MACHINE', 23, 5);
addFloor('rec-water', 'AIO_WATER_COOLER', 24, 5);
addFloor('rec-main-desk', 'AIO_RECEPTION_DESK', 11, 5);
addAnchor('post-rec', 12, 3);
addFloor('seat-rec-1', 'AIO_SOFA_DOWN', 3, 3);
addFloor('rec-table-w', 'AIO_COFFEE_TABLE', 3, 5);
addFloor('seat-rec-2', 'AIO_ARMCHAIR_LEFT', 7, 4);
addFloor('seat-rec-3', 'AIO_SOFA_DOWN', 19, 3);
addFloor('rec-table-e', 'AIO_COFFEE_TABLE', 20, 5);
addFloor('seat-rec-4', 'AIO_ARMCHAIR_RIGHT', 17, 4);
addFloor('seat-rec-5', 'AIO_CHAIR_BACK_BLUE', 4, 7);
addFloor('seat-rec-6', 'AIO_CHAIR_BACK_BLACK', 8, 7);
addFloor('seat-rec-7', 'AIO_CHAIR_BACK_GREEN', 16, 7);
addFloor('seat-rec-8', 'AIO_CHAIR_BACK_RED', 20, 7);
addFloor('rec-plant-sw', 'AIO_PLANT_FERN', 1, 8);
addFloor('rec-plant-se', 'AIO_PLANT_FERN', 24, 8);
addFloor('rec-plant-door-w', 'AIO_PLANT_MONSTERA', 9, 8);
addFloor('rec-plant-door-e', 'AIO_PLANT_MONSTERA', 15, 8);
addFloor('hall-plant-w', 'AIO_PLANT_FICUS', 1, 11);
addFloor('hall-plant-mid', 'AIO_PLANT_FICUS', 14, 11);
addFloor('hall-plant-rec', 'AIO_PLANT_MONSTERA', 18, 11);
addFloor('hall-plant-vnd', 'AIO_PLANT_MONSTERA', 31, 11);
addFloor('hall-plant-e', 'AIO_PLANT_MONSTERA', 44, 11);

// Vendas e peças — uma sala só, piso único de madeira: balcão comprido de
// atendimento ao longo da fileira 5 (mesa, balcões, impressora, balcão de
// peças e vitrine), com nove cadeiras do lado do cliente, e prateleiras
// de peças na parede norte. Um vão livre no meio liga a porta ao fundo.
addWall('vnd-clock', 'AIO_CLOCK', 40, 0);
addWall('pcs-shelf-wall-w', 'AIO_SHELF_WALL', 30, 0);
addWall('pcs-shelf-wall-e', 'AIO_SHELF_WALL', 43, 0);
addFloor('vnd-filing-1', 'AIO_FILING_CABINET', 27, 2);
addFloor('vnd-filing-2', 'AIO_FILING_CABINET', 28, 2);
addFloor('vnd-shelf-1', 'AIO_BOOKSHELF_0', 30, 2);
addFloor('vnd-shelf-2', 'AIO_BOOKSHELF_1', 33, 2);
addFloor('vnd-binders', 'AIO_BINDER_SHELF', 36, 2);
addFloor('vnd-binders-2', 'AIO_BINDER_SHELF', 38, 2);
addFloor('vnd-cooler', 'AIO_WATER_COOLER', 46, 2);
addFloor('vnd-plant-n', 'AIO_PLANT_BONSAI', 48, 2);
addFloor('vnd-palm-nw', 'AIO_PLANT_PALM', 26, 3);
addAnchor('post-vnd', 30, 3);
addFloor('pcs-shelf-1', 'AIO_BOOKSHELF_1', 35, 3);
addFloor('pcs-shelf-4', 'ASSET_18', 37, 3);
addFloor('pcs-shelf-2', 'ASSET_18', 40, 3);
addFloor('pcs-shelf-5', 'ASSET_18', 42, 3);
addFloor('pcs-shelf-3', 'ASSET_18', 44, 3);
addFloor('vnd-desk', 'AIO_DESK_WOOD_0', 29, 5);
addFloor('vnd-counter-1', 'AIO_COUNTER_DRAWERS', 31, 5);
addFloor('vnd-counter-2', 'AIO_COUNTER_PLAIN', 32, 5);
addFloor('vnd-printer', 'AIO_PRINTER', 33, 5);
addFloor('vnd-counter-3', 'AIO_COUNTER_DRAWERS', 34, 5);
addFloor('vnd-counter-4', 'AIO_COUNTER_PLAIN', 35, 5);
addFloor('vnd-counter-5', 'AIO_COUNTER_DRAWERS', 36, 5);
addFloor('vnd-counter-6', 'AIO_COUNTER_PLAIN', 37, 5);
addFloor('pcs-counter', 'AIO_COUNTER_DRAWERS', 38, 5);
addFloor('vnd-counter-7', 'AIO_COUNTER_PLAIN', 39, 5);
addFloor('pcs-display', 'ASSET_136', 40, 5);
addFloor('vnd-counter-8', 'AIO_COUNTER_DRAWERS', 42, 5);
addFloor('vnd-counter-9', 'AIO_COUNTER_PLAIN', 43, 5);
addFloor('vnd-counter-10', 'AIO_COUNTER_DRAWERS', 44, 5);
addFloor('vnd-counter-11', 'AIO_COUNTER_PLAIN', 45, 5);
addFloor('pcs-crates', 'ASSET_139', 46, 5);
addFloor('seat-vnd-balc-01', 'AIO_CHAIR_BACK_BLUE', 29, 6);
addFloor('seat-vnd-balc-02', 'AIO_CHAIR_BACK_BLACK', 31, 6);
addFloor('seat-vnd-balc-03', 'AIO_CHAIR_BACK_GREEN', 33, 6);
addFloor('seat-vnd-balc-04', 'AIO_CHAIR_BACK_RED', 35, 6);
addFloor('seat-vnd-balc-05', 'AIO_CHAIR_BACK_BLUE', 37, 6);
addFloor('seat-vnd-balc-06', 'AIO_CHAIR_BACK_BLACK', 39, 6);
addFloor('seat-vnd-balc-07', 'AIO_CHAIR_BACK_GREEN', 41, 6);
addFloor('seat-vnd-balc-08', 'AIO_CHAIR_BACK_RED', 43, 6);
addFloor('seat-vnd-balc-09', 'AIO_CHAIR_BACK_BLUE', 45, 6);
addFloor('pcs-crates-w', 'ASSET_135', 46, 6);
addFloor('pcs-tires-1', 'AC_TIRE_STACK', 48, 3);
addFloor('pcs-tires-2', 'AC_TIRE_STACK', 48, 4);
addFloor('pcs-tires-3', 'AC_TIRE_STACK', 47, 6);
addFloor('pcs-tires-4', 'AC_TIRE_STACK', 48, 6);
addFloor('pcs-tires-5', 'AC_TIRE_STACK', 47, 8);
addFloor('pcs-tires-6', 'AC_TIRE_STACK', 48, 8);
addFloor('pcs-rack-w', 'ASSET_24', 34, 7, RACK_STEEL);
addFloor('pcs-rack-e', 'ASSET_24', 46, 7, RACK_STEEL);
addFloor('vnd-plant-s', 'AIO_PLANT_BONSAI', 26, 8);

// Financeiro — dois balcões contínuos de atendimento, no mesmo padrão do
// balcão de vendas: só balcões numa fileira (sem mesa intercalada e sem
// buraco), com oito cadeiras do lado do cliente em cada um. As oito
// estações dos atendentes ficam atrás do balcão norte (fileira 15) e são
// inseridas antes dos balcões para o balcão desenhar na frente no empate
// de z. Circulação livre entre os balcões e até cada cadeira.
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
addAnchor('post-fin', 8, 15);
addFloor('fin-desk-1', 'AIO_DESK_WOOD_0', 2, 17);
addFloor('fin-desk-2', 'AIO_DESK_WOOD_1', 4, 17);
addFloor('fin-desk-3', 'AIO_DESK_WOOD_2', 6, 17);
addFloor('fin-desk-4', 'AIO_DESK_WOOD_0', 10, 17);
addFloor('fin-desk-5', 'AIO_DESK_WOOD_1', 12, 17);
addFloor('fin-desk-6', 'AIO_DESK_WOOD_2', 14, 17);
addFloor('fin-desk-7', 'AIO_DESK_WOOD_0', 16, 17);
addFloor('fin-desk-8', 'AIO_DESK_WOOD_1', 18, 17);
for (let col = 2; col <= 16; col++) {
  addFloor(`fin-counter-n-${String(col).padStart(2, '0')}`, col % 2 === 0 ? 'AIO_COUNTER_PLAIN' : 'AIO_COUNTER_DRAWERS', col, 17);
}
addFloor('seat-fin-balc-01', 'AIO_CHAIR_BACK_GREEN', 2, 18);
addFloor('seat-fin-balc-02', 'AIO_CHAIR_BACK_BLUE', 4, 18);
addFloor('seat-fin-balc-03', 'AIO_CHAIR_BACK_BLACK', 6, 18);
addFloor('seat-fin-balc-04', 'AIO_CHAIR_BACK_GREEN', 8, 18);
addFloor('seat-fin-balc-05', 'AIO_CHAIR_BACK_RED', 10, 18);
addFloor('seat-fin-balc-06', 'AIO_CHAIR_BACK_BLACK', 12, 18);
addFloor('seat-fin-balc-07', 'AIO_CHAIR_BACK_BLUE', 14, 18);
addFloor('seat-fin-balc-08', 'AIO_CHAIR_BACK_RED', 16, 18);
for (let col = 2; col <= 16; col++) {
  addFloor(`fin-counter-s-${String(col).padStart(2, '0')}`, col % 2 === 0 ? 'AIO_COUNTER_PLAIN' : 'AIO_COUNTER_DRAWERS', col, 20);
}
addFloor('fin-bin', 'AIO_TRASH_BIN', 17, 20);
addFloor('seat-fin-balc-09', 'AIO_CHAIR_BACK_BLUE', 2, 21);
addFloor('seat-fin-balc-10', 'AIO_CHAIR_BACK_RED', 4, 21);
addFloor('seat-fin-balc-11', 'AIO_CHAIR_BACK_GREEN', 6, 21);
addFloor('seat-fin-balc-12', 'AIO_CHAIR_BACK_BLUE', 8, 21);
addFloor('seat-fin-balc-13', 'AIO_CHAIR_BACK_BLACK', 10, 21);
addFloor('seat-fin-balc-14', 'AIO_CHAIR_BACK_GREEN', 12, 21);
addFloor('seat-fin-balc-15', 'AIO_CHAIR_BACK_RED', 14, 21);
addFloor('seat-fin-balc-16', 'AIO_CHAIR_BACK_BLACK', 16, 21);
addFloor('fin-plant-w', 'AIO_PLANT_FERN', 1, 17);
addFloor('fin-plant-e', 'AIO_PLANT_FICUS', 21, 22);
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
  // O pórtico tem três linhas de fundo e cada coluna tem duas. Alinhe seus topos.
  addFloor(`ofc-lift-${id}`, 'AC_LIFT_STATIC', col, row + 3);
  addFloor(`ofc-car-${id}`, car, col + 1, row + 2);
  addFloor(`ofc-lift-post-w-${id}`, 'AC_LIFT_POST_L', col, row + 2);
  addFloor(`ofc-lift-post-e-${id}`, 'AC_LIFT_POST_R', col + 4, row + 2);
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
