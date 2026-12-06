#!/usr/bin/env node
/**
 * Cozimento de sprites Autocenter → autocenter-sprites-addon.json (merge no cliente).
 *
 * Fontes opcionais (gitignored em assets-src/autocenter/):
 * - minzinn/*.png — MinZinn Pixel Vehicles (CC BY 4.0) https://minzinn.itch.io/pixel-art-vehicles
 * - garage-tycoon/LICENSE.txt + PNGs — só se a licença permitir redistribuição em public/
 *
 * NÃO usar Cyber City Autoshop (pago).
 *
 * Sem PNGs locais: gera placeholders AC_* + cópia estável do elevador AIO.
 * PNG: requer `npm install -D pngjs` para decodificar arquivos em minzinn/.
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'assets-src', 'autocenter');
const MINZINN_DIR = path.join(SRC_DIR, 'minzinn');
const GARAGE_DIR = path.join(SRC_DIR, 'garage-tycoon');
const BASE_BUNDLE = path.join(ROOT, 'web', 'public', 'assets', 'office-sprites-bundle.json');
const OUT_ADDON = path.join(ROOT, 'web', 'public', 'assets', 'autocenter-sprites-addon.json');
const CREDITS = path.join(ROOT, 'LICENSE-CREDITS.md');

const CAR_PALETTES = [
  { id: 'AC_CAR_SIDE', body: '#C43828', trim: '#2A2A2A' },
  { id: 'AC_CAR_SIDE_BLUE', body: '#2E6BD4', trim: '#2A2A2A' },
  { id: 'AC_CAR_SIDE_GREEN', body: '#3A9E4A', trim: '#2A2A2A' },
  { id: 'AC_CAR_SIDE_YELLOW', body: '#D4B82E', trim: '#2A2A2A' },
  { id: 'AC_CAR_SIDE_SILVER', body: '#B8BCC4', trim: '#4A4F55' },
  { id: 'AC_CAR_SIDE_BLACK', body: '#35373A', trim: '#9A9DA3' },
];

function emptySprite(h, w, fill = '') {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function cloneSprite(s) {
  return s.map((row) => row.slice());
}

function paintRect(sprite, x0, y0, w, h, color) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (sprite[y]?.[x] !== undefined) sprite[y][x] = color;
    }
  }
}

function paintCarSide(palette) {
  const W = 48;
  const H = 32;
  const s = emptySprite(H, W, '');
  paintRect(s, 6, 18, 36, 6, '#1A1A1A'); // tires shadow
  paintRect(s, 8, 12, 32, 8, palette.body);
  paintRect(s, 28, 8, 14, 6, palette.body);
  paintRect(s, 30, 10, 8, 4, '#A8D8F0'); // windshield
  paintRect(s, 10, 14, 16, 4, palette.trim);
  paintRect(s, 8, 20, 8, 6, '#151515');
  paintRect(s, 32, 20, 8, 6, '#151515');
  paintRect(s, 8, 21, 6, 4, '#3A3A3A');
  paintRect(s, 34, 21, 6, 4, '#3A3A3A');
  paintRect(s, 40, 16, 2, 2, '#F4C430'); // headlight
  return s;
}

function paintTireStack() {
  const s = emptySprite(24, 16, '');
  for (let i = 0; i < 3; i++) {
    const y = 14 - i * 6;
    paintRect(s, 3, y, 10, 5, '#2B2B2B');
    paintRect(s, 5, y + 1, 6, 3, '#4A4A4A');
  }
  return s;
}

function paintToolBench() {
  const s = emptySprite(32, 32, '');
  paintRect(s, 2, 20, 28, 6, '#6B4A2A');
  paintRect(s, 4, 10, 24, 10, '#7A7E85');
  paintRect(s, 6, 12, 4, 6, '#C43828');
  paintRect(s, 12, 12, 4, 6, '#2E6BD4');
  paintRect(s, 18, 12, 4, 6, '#D4B82E');
  paintRect(s, 4, 26, 4, 6, '#4A4A4A');
  paintRect(s, 24, 26, 4, 6, '#4A4A4A');
  return s;
}

function garageTycoonRedistributionOk() {
  const licensePath = path.join(GARAGE_DIR, 'LICENSE.txt');
  if (!fs.existsSync(licensePath)) return false;
  const text = fs.readFileSync(licensePath, 'utf8');
  const lower = text.toLowerCase();
  if (/no\s+redistribut|not\s+redistribut|personal\s+use\s+only|do\s+not\s+(share|distribute)/i.test(text)) {
    return false;
  }
  return (
    /\bredistribut/i.test(text) &&
    (/\binclude\b.*\b(asset|file|png)/i.test(text) || /\bcommercial\b.*\bproduct/i.test(text))
  );
}

function loadPngSprite(filePath) {
  let PNG;
  try {
    PNG = require('pngjs').PNG;
  } catch {
    console.warn('[bake-autocenter] pngjs não instalado — rode npm install -D pngjs para importar PNGs.');
    return null;
  }
  const data = fs.readFileSync(filePath);
  const png = PNG.sync.read(data);
  const sprite = emptySprite(png.height, png.width, '');
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const i = (png.width * y + x) << 2;
      const a = png.data[i + 3];
      if (a < 16) continue;
      const r = png.data[i].toString(16).padStart(2, '0');
      const g = png.data[i + 1].toString(16).padStart(2, '0');
      const b = png.data[i + 2].toString(16).padStart(2, '0');
      sprite[y][x] = `#${r}${g}${b}`.toUpperCase();
    }
  }
  return sprite;
}

function pickMinZinnCarSprites() {
  if (!fs.existsSync(MINZINN_DIR)) return [];
  const files = fs
    .readdirSync(MINZINN_DIR, { withFileTypes: true })
    .filter((e) => e.isFile() && /\.png$/i.test(e.name))
    .map((e) => path.join(MINZINN_DIR, e.name))
    .sort();
  return files.slice(0, CAR_PALETTES.length);
}

function catalogCar(id, label, w, h, fpW, fpH, bg = 1) {
  return {
    id,
    label,
    category: 'decor',
    width: w,
    height: h,
    footprintW: fpW,
    footprintH: fpH,
    isDesk: false,
    backgroundTiles: bg,
  };
}

function main() {
  const base = JSON.parse(fs.readFileSync(BASE_BUNDLE, 'utf8'));
  const sprites = {};
  const catalog = [];
  const notes = [];

  const liftSrc = base.sprites.AIO_ELEVATOR;
  if (liftSrc) {
    sprites.AC_LIFT_STATIC = cloneSprite(liftSrc);
    catalog.push({
      id: 'AC_LIFT_STATIC',
      label: 'Elevador Oficina',
      category: 'wall',
      width: 32,
      height: 32,
      footprintW: 2,
      footprintH: 2,
      isDesk: false,
      backgroundTiles: 1,
      canPlaceOnWalls: false,
    });
  }

  sprites.AC_TIRE_STACK = paintTireStack();
  catalog.push({
    id: 'AC_TIRE_STACK',
    label: 'Pilha de Pneus',
    category: 'decor',
    width: 16,
    height: 24,
    footprintW: 1,
    footprintH: 1,
    isDesk: false,
    backgroundTiles: 0,
  });

  sprites.AC_TOOL_BENCH = paintToolBench();
  catalog.push({
    id: 'AC_TOOL_BENCH',
    label: 'Bancada Ferramentas',
    category: 'decor',
    width: 32,
    height: 32,
    footprintW: 2,
    footprintH: 2,
    isDesk: false,
    backgroundTiles: 1,
  });

  const minzinnFiles = pickMinZinnCarSprites();
  if (minzinnFiles.length) {
    notes.push(`MinZinn: ${minzinnFiles.length} PNG(s) local(is).`);
    minzinnFiles.forEach((file, i) => {
      const sprite = loadPngSprite(file);
      const meta = CAR_PALETTES[i] ?? CAR_PALETTES[0];
      if (!sprite) {
        sprites[meta.id] = paintCarSide(meta);
        notes.push(`${path.basename(file)}: fallback procedural.`);
        return;
      }
      sprites[meta.id] = sprite;
      const h = sprite.length;
      const w = sprite[0]?.length ?? 16;
      catalog.push(
        catalogCar(meta.id, `Veículo (${path.basename(file, '.png')})`, w, h, Math.max(1, Math.ceil(w / 16)), Math.max(1, Math.ceil(h / 16))),
      );
    });
  } else {
    notes.push('MinZinn: nenhum PNG em assets-src/autocenter/minzinn/ — carros procedurais.');
    for (const meta of CAR_PALETTES) {
      sprites[meta.id] = paintCarSide(meta);
      catalog.push(catalogCar(meta.id, `Veículo ${meta.id.replace('AC_CAR_SIDE_', '')}`, 48, 32, 3, 2));
    }
  }

  if (garageTycoonRedistributionOk()) {
    notes.push('Garage Tycoon: LICENSE.txt permite redistribuição — import não implementado nesta entrega (manual).');
  } else {
    notes.push('Garage Tycoon: não usado (LICENSE ausente ou redistribuição não verificada).');
  }

  const addon = {
    generatedAt: new Date().toISOString(),
    licenseNotes: notes,
    creditsFile: 'LICENSE-CREDITS.md',
    catalog,
    sprites,
  };

  fs.writeFileSync(OUT_ADDON, JSON.stringify(addon));
  console.log('Wrote', OUT_ADDON, `(${catalog.length} catalog entries)`);
  for (const n of notes) console.log(' —', n);

  if (!fs.existsSync(CREDITS)) {
    console.warn('Aviso: LICENSE-CREDITS.md não encontrado na raiz.');
  }
}

main();