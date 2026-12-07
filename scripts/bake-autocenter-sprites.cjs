#!/usr/bin/env node
/**
 * Cozimento de sprites Autocenter → autocenter-sprites-addon.json (merge no cliente).
 *
 * Sprites pixel-art desenhados em 16-bit para a oficina do Autocenter:
 * - 6 veículos 48×32 em 3 silhuetas distintas (Sedan Esportivo, Hatchback, SUV)
 * - Elevador hidráulico automotivo de 2 colunas (pórtico + base + colunas L/R com motor)
 * - Pilha de pneus 16×24 e bancada de ferramentas profissional 32×32
 */
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const OUT_ADDON = path.join(ROOT, 'web', 'public', 'assets', 'autocenter-sprites-addon.json');
const CREDITS = path.join(ROOT, 'LICENSE-CREDITS.md');

const CAR_PALETTES = [
  {
    id: 'AC_CAR_SIDE',
    label: 'Sedan Vermelho',
    style: 'sedan',
    hi: '#F05A4A',
    base: '#C93026',
    mid: '#9C1F1A',
    dark: '#691312',
    trim: '#262B34',
  },
  {
    id: 'AC_CAR_SIDE_BLUE',
    label: 'Hatch Azul',
    style: 'hatch',
    hi: '#5CA4FA',
    base: '#2563EB',
    mid: '#1D4AB5',
    dark: '#132F75',
    trim: '#232830',
  },
  {
    id: 'AC_CAR_SIDE_GREEN',
    label: 'SUV Verde',
    style: 'suv',
    hi: '#5CC474',
    base: '#2E8B47',
    mid: '#206634',
    dark: '#144222',
    trim: '#20262B',
  },
  {
    id: 'AC_CAR_SIDE_YELLOW',
    label: 'Hatch Amarelo',
    style: 'hatch',
    hi: '#FCE36B',
    base: '#EAB308',
    mid: '#B88407',
    dark: '#7A5405',
    trim: '#22262E',
  },
  {
    id: 'AC_CAR_SIDE_SILVER',
    label: 'Sedan Prata',
    style: 'sedan',
    hi: '#EEF2F7',
    base: '#B8C1CE',
    mid: '#8793A4',
    dark: '#586272',
    trim: '#2A303A',
  },
  {
    id: 'AC_CAR_SIDE_BLACK',
    label: 'SUV Preto',
    style: 'suv',
    hi: '#6B7280',
    base: '#373D47',
    mid: '#232830',
    dark: '#15181E',
    trim: '#7D8696',
  },
];

function emptySprite(h, w, fill = '') {
  return Array.from({ length: h }, () => Array.from({ length: w }, () => fill));
}

function setPx(s, x, y, color) {
  if (y >= 0 && y < s.length && x >= 0 && x < s[0].length) {
    s[y][x] = color;
  }
}

function paintRect(s, x0, y0, w, h, color) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) setPx(s, x, y, color);
  }
}

function paintHLine(s, x0, x1, y, color) {
  for (let x = x0; x <= x1; x++) setPx(s, x, y, color);
}

function paintVLine(s, x, y0, y1, color) {
  for (let y = y0; y <= y1; y++) setPx(s, x, y, color);
}

/** Roda redonda 8×8 com pneu, aro liga-leve e cubo central. */
function paintWheel(s, cx, cy, big = false) {
  const r = big ? 4 : 3.6;
  const r2 = r * r;
  const rimR2 = big ? 5.2 : 4.2;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) continue;
      const x = cx + dx;
      const y = cy + dy;
      if (d2 <= 1.2) {
        setPx(s, x, y, '#475569'); // cubo central
      } else if (d2 <= rimR2) {
        // raios do aro liga-leve
        const spoke = dx === 0 || dy === 0 || Math.abs(dx) === Math.abs(dy);
        setPx(s, x, y, spoke ? '#E2E8F0' : '#94A3B8');
      } else if (dy < 0 && d2 > r2 - 2.2) {
        setPx(s, x, y, '#2B303B'); // brilho leve no topo do pneu
      } else {
        setPx(s, x, y, '#14171D'); // borracha do pneu
      }
    }
  }
}

/** Sombra elíptica no piso sob o chassi. */
function paintGroundShadow(s, x0, x1, y) {
  paintHLine(s, x0 + 2, x1 - 2, y - 1, '#1A1E26');
  paintHLine(s, x0, x1, y, '#151820');
  paintHLine(s, x0 + 3, x1 - 3, y + 1, '#1E232C');
}

/** Veículo 48×32 em 3 silhuetas detalhadas (virado p/ direita). */
function paintCar(p) {
  const W = 48;
  const H = 32;
  const s = emptySprite(H, W, '');
  const OUT = '#12151C';
  const GL_HI = '#D4F2FF';
  const GL_MD = '#6BA8DC';
  const GL_DK = '#2B4C6F';

  if (p.style === 'sedan') {
    paintGroundShadow(s, 4, 43, 27);
    // Carroceria principal (silhueta sedan esportivo)
    paintRect(s, 4, 15, 40, 10, p.base);
    paintRect(s, 3, 17, 42, 7, p.base);
    // Capô inclinado e porta-malas
    paintHLine(s, 5, 13, 14, p.hi);
    paintHLine(s, 32, 42, 14, p.hi);
    paintHLine(s, 34, 43, 15, p.hi);
    // Cabine/teto curvo
    paintRect(s, 13, 9, 19, 6, p.base);
    paintHLine(s, 15, 29, 8, p.hi);
    paintHLine(s, 14, 30, 9, p.hi);
    // Contorno superior
    paintHLine(s, 15, 29, 7, OUT);
    setPx(s, 14, 8, OUT); setPx(s, 30, 8, OUT);
    setPx(s, 13, 9, OUT); setPx(s, 31, 9, OUT);
    setPx(s, 12, 10, OUT); setPx(s, 32, 10, OUT);
    setPx(s, 11, 11, OUT); setPx(s, 33, 11, OUT);
    setPx(s, 10, 12, OUT); setPx(s, 34, 12, OUT);
    setPx(s, 9, 13, OUT); setPx(s, 35, 13, OUT);
    paintHLine(s, 4, 9, 14, OUT);
    paintHLine(s, 35, 42, 14, OUT);
    setPx(s, 3, 15, OUT); setPx(s, 43, 15, OUT);
    setPx(s, 2, 16, OUT); setPx(s, 44, 16, OUT);
    paintVLine(s, 2, 17, 23, OUT);
    paintVLine(s, 45, 17, 23, OUT);
    paintHLine(s, 3, 44, 24, OUT);
    // Sombreamento metálico 4 tons
    paintHLine(s, 4, 43, 16, p.hi);
    paintRect(s, 4, 20, 40, 2, p.mid);
    paintRect(s, 4, 22, 40, 2, p.dark);
    paintHLine(s, 5, 42, 23, p.trim); // saia lateral
    // Vidros com reflexo diagonal
    paintRect(s, 13, 10, 19, 4, GL_MD);
    paintHLine(s, 14, 30, 10, GL_DK);
    paintHLine(s, 12, 32, 13, GL_DK);
    // Reflexo diagonal nos vidros
    setPx(s, 16, 11, GL_HI); setPx(s, 15, 12, GL_HI);
    setPx(s, 25, 11, GL_HI); setPx(s, 24, 12, GL_HI);
    setPx(s, 29, 11, GL_HI); setPx(s, 28, 12, GL_HI);
    // Coluna B + divisória de portas + retrovisor + maçanetas
    paintVLine(s, 21, 10, 22, p.dark);
    paintVLine(s, 22, 10, 14, OUT);
    paintRect(s, 30, 13, 3, 2, p.dark); // retrovisor
    setPx(s, 31, 13, p.hi);
    paintHLine(s, 17, 19, 17, '#CBD5E1'); // maçaneta tras
    paintHLine(s, 25, 27, 17, '#CBD5E1'); // maçaneta diant
    // Para-choques, farol LED, seta e lanterna traseira
    paintRect(s, 42, 17, 3, 3, '#FEF08A'); // farol
    setPx(s, 44, 17, '#FFFFFF');
    setPx(s, 43, 20, '#F59E0B'); // seta
    paintRect(s, 43, 21, 2, 3, '#1E242E'); // grade frontal
    paintRect(s, 3, 16, 3, 3, '#EF4444'); // lanterna traseira
    setPx(s, 3, 17, '#FCA5A5');
    paintRect(s, 3, 21, 3, 3, '#1E242E'); // para-choque tras
    // Caixas de roda + rodas
    paintRect(s, 8, 20, 9, 5, OUT);
    paintRect(s, 31, 20, 9, 5, OUT);
    paintWheel(s, 12, 24, false);
    paintWheel(s, 35, 24, false);
  } else if (p.style === 'hatch') {
    paintGroundShadow(s, 5, 42, 27);
    // Carroceria hatchback moderna (traseira curta + aerofólio)
    paintRect(s, 6, 14, 37, 10, p.base);
    paintRect(s, 5, 16, 39, 8, p.base);
    paintRect(s, 9, 8, 22, 6, p.base);
    paintHLine(s, 10, 29, 8, p.hi);
    paintHLine(s, 7, 10, 8, p.dark); // aerofólio traseiro
    paintHLine(s, 32, 42, 15, p.hi);
    // Contorno limpo
    paintHLine(s, 9, 29, 7, OUT);
    setPx(s, 8, 8, OUT); setPx(s, 30, 8, OUT);
    setPx(s, 7, 9, OUT); setPx(s, 31, 9, OUT);
    setPx(s, 6, 10, OUT); setPx(s, 32, 10, OUT);
    setPx(s, 6, 11, OUT); setPx(s, 33, 11, OUT);
    setPx(s, 5, 12, OUT); setPx(s, 34, 12, OUT);
    setPx(s, 5, 13, OUT); setPx(s, 35, 13, OUT);
    paintHLine(s, 35, 42, 14, OUT);
    setPx(s, 43, 15, OUT);
    paintVLine(s, 4, 14, 23, OUT);
    paintVLine(s, 44, 16, 23, OUT);
    paintHLine(s, 5, 43, 24, OUT);
    // Sombreamento 4 tons
    paintHLine(s, 6, 42, 16, p.hi);
    paintRect(s, 6, 20, 37, 2, p.mid);
    paintRect(s, 6, 22, 37, 2, p.dark);
    paintHLine(s, 6, 42, 23, p.trim);
    // Vidros
    paintRect(s, 9, 9, 22, 5, GL_MD);
    paintHLine(s, 10, 29, 9, GL_DK);
    paintHLine(s, 8, 32, 13, GL_DK);
    setPx(s, 12, 10, GL_HI); setPx(s, 11, 11, GL_HI);
    setPx(s, 23, 10, GL_HI); setPx(s, 22, 11, GL_HI);
    setPx(s, 28, 10, GL_HI); setPx(s, 27, 11, GL_HI);
    // Coluna B + portas + retrovisor
    paintVLine(s, 19, 9, 22, p.dark);
    paintVLine(s, 20, 9, 13, OUT);
    paintRect(s, 29, 13, 3, 2, p.dark);
    setPx(s, 30, 13, p.hi);
    paintHLine(s, 14, 16, 17, '#CBD5E1');
    paintHLine(s, 23, 25, 17, '#CBD5E1');
    // Farol, grade e lanterna
    paintRect(s, 41, 17, 3, 3, '#FEF08A');
    setPx(s, 43, 17, '#FFFFFF');
    setPx(s, 42, 20, '#F59E0B');
    paintRect(s, 42, 21, 2, 3, '#1E242E');
    paintRect(s, 5, 15, 3, 4, '#EF4444');
    setPx(s, 5, 16, '#FCA5A5');
    paintRect(s, 5, 21, 3, 3, '#1E242E');
    // Rodas
    paintRect(s, 9, 20, 9, 5, OUT);
    paintRect(s, 30, 20, 9, 5, OUT);
    paintWheel(s, 13, 24, false);
    paintWheel(s, 34, 24, false);
  } else {
    // SUV robusto com rack de teto e rodas maiores
    paintGroundShadow(s, 4, 44, 28);
    // Rack de teto
    paintHLine(s, 9, 29, 5, '#94A3B8');
    setPx(s, 11, 6, '#475569'); setPx(s, 27, 6, '#475569');
    // Carroceria alta
    paintRect(s, 5, 13, 39, 11, p.base);
    paintRect(s, 4, 15, 41, 9, p.base);
    paintRect(s, 7, 7, 25, 6, p.base);
    paintHLine(s, 8, 30, 7, p.hi);
    paintHLine(s, 33, 43, 13, p.hi);
    // Contorno
    paintHLine(s, 8, 30, 6, OUT);
    setPx(s, 7, 7, OUT); setPx(s, 31, 7, OUT);
    paintVLine(s, 6, 8, 12, OUT);
    setPx(s, 32, 8, OUT); setPx(s, 33, 9, OUT);
    setPx(s, 34, 10, OUT); setPx(s, 35, 11, OUT); setPx(s, 36, 12, OUT);
    paintHLine(s, 36, 43, 12, OUT);
    setPx(s, 44, 13, OUT);
    paintVLine(s, 4, 13, 23, OUT);
    paintVLine(s, 45, 14, 23, OUT);
    paintHLine(s, 5, 44, 24, OUT);
    // Sombreamento 4 tons + friso
    paintHLine(s, 5, 43, 15, p.hi);
    paintRect(s, 5, 19, 39, 3, p.mid);
    paintRect(s, 5, 22, 39, 2, p.dark);
    paintHLine(s, 5, 43, 23, '#1E242E'); // estribo lateral
    // Vidros amplos
    paintRect(s, 8, 8, 25, 5, GL_MD);
    paintHLine(s, 8, 31, 8, GL_DK);
    paintHLine(s, 8, 34, 12, GL_DK);
    setPx(s, 11, 9, GL_HI); setPx(s, 10, 10, GL_HI);
    setPx(s, 21, 9, GL_HI); setPx(s, 20, 10, GL_HI);
    setPx(s, 29, 9, GL_HI); setPx(s, 28, 10, GL_HI);
    // Colunas B e C + retrovisor + maçanetas
    paintVLine(s, 16, 8, 12, OUT);
    paintVLine(s, 24, 8, 22, p.dark);
    paintVLine(s, 25, 8, 12, OUT);
    paintRect(s, 31, 12, 3, 2, p.dark);
    setPx(s, 32, 12, p.hi);
    paintHLine(s, 19, 21, 16, '#CBD5E1');
    paintHLine(s, 27, 29, 16, '#CBD5E1');
    // Farol robusto, grade frontal e lanterna
    paintRect(s, 42, 15, 3, 3, '#FEF08A');
    setPx(s, 44, 15, '#FFFFFF');
    setPx(s, 43, 18, '#F59E0B');
    paintRect(s, 43, 19, 2, 4, '#111827');
    paintHLine(s, 43, 44, 20, '#64748B');
    paintRect(s, 5, 14, 3, 4, '#EF4444');
    setPx(s, 5, 15, '#FCA5A5');
    paintRect(s, 5, 20, 3, 3, '#111827');
    // Caixas de roda com moldura preta + rodas maiores
    paintRect(s, 8, 19, 10, 6, OUT);
    paintRect(s, 31, 19, 10, 6, OUT);
    paintWheel(s, 13, 24, true);
    paintWheel(s, 36, 24, true);
  }

  return s;
}

/**
 * Elevador Automotivo Hidráulico — Parte 1: Pórtico superior + Base/Braços no piso (80×48 = 5×3 tiles).
 * Posicionado em (col, row), renderiza ATRÁS/EMBAIXO do carro em (col+1, row+2).
 */
function paintAutomotiveLiftBase() {
  const W = 80;
  const H = 48;
  const s = emptySprite(H, W, '');
  const OUT = '#0F172A';
  const BLUE_HI = '#60A5FA';
  const BLUE = '#2563EB';
  const BLUE_DK = '#1E3A8A';
  const STEEL_HI = '#94A3B8';
  const STEEL = '#475569';
  const STEEL_DK = '#1E293B';
  const YEL = '#FACC15';
  const RED = '#DC2626';

  // 1) Pórtico superior transversal (conecta o topo das duas colunas em y=16)
  paintRect(s, 4, 10, 72, 9, BLUE);
  paintHLine(s, 4, 75, 9, OUT);
  paintHLine(s, 4, 75, 19, OUT);
  paintVLine(s, 3, 10, 18, OUT);
  paintVLine(s, 76, 10, 18, OUT);
  paintHLine(s, 5, 74, 10, BLUE_HI);
  paintHLine(s, 5, 74, 11, BLUE_HI);
  paintHLine(s, 5, 74, 17, BLUE_DK);
  paintHLine(s, 5, 74, 18, BLUE_DK);
  // Placa central do pórtico + mangueira hidráulica preta
  paintRect(s, 31, 12, 18, 5, '#1E293B');
  paintHLine(s, 32, 47, 13, YEL);
  paintHLine(s, 33, 46, 15, '#94A3B8');
  paintHLine(s, 12, 30, 14, '#0F172A');
  paintHLine(s, 49, 67, 14, '#0F172A');
  // Listras de segurança nas pontas do pórtico
  for (let x = 5; x <= 11; x++) {
    paintVLine(s, x, 12, 16, (x % 2 === 0) ? YEL : '#111827');
  }
  for (let x = 68; x <= 74; x++) {
    paintVLine(s, x, 12, 16, (x % 2 === 0) ? YEL : '#111827');
  }

  // 2) Placa de piso + trilho central de cabos + braços articulados telescópicos (y=34..47)
  paintRect(s, 10, 36, 60, 10, '#2B323D');
  paintHLine(s, 10, 69, 36, '#3F4856');
  paintHLine(s, 10, 69, 45, '#1B2028');
  // Faixas de segurança amarela/preta nas bordas inferior/superior do box
  for (let x = 14; x <= 65; x += 4) {
    paintRect(s, x, 34, 2, 2, YEL);
    paintRect(s, x + 2, 34, 2, 2, '#1E242E');
    paintRect(s, x, 46, 2, 2, YEL);
    paintRect(s, x + 2, 46, 2, 2, '#1E242E');
  }
  // Braços articulados saindo das colunas até as 4 sapatas de apoio
  // Braço esquerdo (traseiro e dianteiro)
  paintRect(s, 12, 38, 16, 3, STEEL);
  paintHLine(s, 12, 27, 38, STEEL_HI);
  paintHLine(s, 12, 27, 40, STEEL_DK);
  paintRect(s, 24, 37, 5, 5, '#111827'); // sapata borracha
  paintRect(s, 25, 38, 3, 3, RED);
  // Braço direito
  paintRect(s, 52, 38, 16, 3, STEEL);
  paintHLine(s, 52, 67, 38, STEEL_HI);
  paintHLine(s, 52, 67, 40, STEEL_DK);
  paintRect(s, 51, 37, 5, 5, '#111827'); // sapata borracha
  paintRect(s, 52, 38, 3, 3, RED);
  // Placa de proteção central (cabo equalizador)
  paintRect(s, 36, 37, 8, 8, STEEL_DK);
  paintHLine(s, 37, 42, 38, STEEL);
  paintHLine(s, 37, 42, 43, '#111827');

  return s;
}

/**
 * Coluna hidráulica do elevador (16×48 = 1×3 tiles).
 * side = 'left' inclui unidade hidráulica (motor preto + tanque de óleo branco + botão).
 */
function paintAutomotiveLiftPost(side) {
  const W = 16;
  const H = 48;
  const s = emptySprite(H, W, '');
  const OUT = '#0F172A';
  const BLUE_HI = '#60A5FA';
  const BLUE = '#2563EB';
  const BLUE_DK = '#1E3A8A';
  const CHROME_HI = '#E2E8F0';
  const CHROME = '#94A3B8';
  const STEEL = '#475569';
  const YEL = '#FACC15';
  const RED = '#EF4444';

  const colX = side === 'left' ? 5 : 3; // coluna de 8px de largura
  // Coluna vertical perfil H (y=0..41)
  paintRect(s, colX, 0, 8, 42, BLUE);
  paintVLine(s, colX - 1, 0, 41, OUT);
  paintVLine(s, colX + 8, 0, 41, OUT);
  paintVLine(s, colX, 0, 41, BLUE_HI);
  paintVLine(s, colX + 1, 0, 41, BLUE_HI);
  paintVLine(s, colX + 6, 0, 41, BLUE_DK);
  paintVLine(s, colX + 7, 0, 41, BLUE_DK);
  // Rasgo central + pistão cromado hidráulico
  paintRect(s, colX + 3, 3, 2, 36, '#1E293B');
  paintVLine(s, colX + 3, 6, 36, CHROME_HI);
  paintVLine(s, colX + 4, 6, 36, CHROME);
  // Carrinho deslizante (carriage) com trava
  paintRect(s, colX - 1, 20, 10, 10, BLUE_DK);
  paintHLine(s, colX, colX + 7, 20, BLUE_HI);
  paintHLine(s, colX, colX + 7, 29, OUT);
  paintRect(s, colX + 1, 23, 6, 4, STEEL);
  // Engate do braço articulado voltado para dentro do box
  if (side === 'left') {
    paintRect(s, colX + 8, 24, 3, 4, STEEL);
    paintHLine(s, colX + 8, colX + 10, 24, CHROME);
    // Unidade hidráulica externa (motor preto + tanque óleo branco + painel)
    paintRect(s, 0, 14, 4, 7, '#1F2937'); // motor elétrico
    paintVLine(s, 1, 15, 19, '#4B5563');
    paintRect(s, 0, 22, 4, 8, '#E2E8F0'); // reservatório de óleo
    paintRect(s, 1, 25, 2, 4, '#FDE68A'); // nível óleo
    paintVLine(s, 0, 14, 29, OUT);
    setPx(s, 2, 12, RED); // botão subida/descida
    setPx(s, 3, 12, '#22C55E');
  } else {
    paintRect(s, 0, 24, 3, 4, STEEL);
    paintHLine(s, 0, 2, 24, CHROME);
    // Alavanca de trava de segurança no lado externo direito
    paintRect(s, colX + 8, 18, 3, 2, RED);
    paintVLine(s, colX + 9, 20, 24, '#94A3B8');
  }

  // Base de aço parafusada no concreto (y=41..46) + faixa de segurança
  paintRect(s, colX - 2, 41, 12, 6, '#334155');
  paintHLine(s, colX - 2, colX + 9, 41, CHROME);
  paintHLine(s, colX - 2, colX + 9, 46, OUT);
  // 4 chumbadores
  setPx(s, colX - 1, 42, CHROME_HI);
  setPx(s, colX + 8, 42, CHROME_HI);
  setPx(s, colX - 1, 45, CHROME_HI);
  setPx(s, colX + 8, 45, CHROME_HI);
  // Faixa de segurança na base
  for (let x = colX - 1; x <= colX + 8; x++) {
    setPx(s, x, 43, x % 2 === 0 ? YEL : '#111827');
    setPx(s, x, 44, x % 2 === 0 ? YEL : '#111827');
  }

  return s;
}

/** Pilha de 3 pneus detalhada (16×24). */
function paintTireStack() {
  const s = emptySprite(24, 16, '');
  paintHLine(s, 3, 12, 22, '#151820'); // sombra
  for (let i = 0; i < 3; i++) {
    const y = 16 - i * 6;
    paintRect(s, 2, y, 12, 5, '#1F242D');
    paintHLine(s, 3, 12, y - 1, '#12151C');
    paintHLine(s, 3, 12, y + 5, '#12151C');
    paintHLine(s, 3, 12, y, '#3B4252'); // brilho superior
    // Sulcos da banda de rodagem
    for (let x = 3; x <= 12; x += 2) setPx(s, x, y + 2, '#11141A');
    // Furo interno visível no pneu do topo
    if (i === 2) {
      paintRect(s, 5, y, 6, 2, '#0F1218');
      paintHLine(s, 6, 9, y, '#2B313D');
    }
  }
  return s;
}

/** Bancada profissional de mecânico com gaveteiro vermelho, morsa azul e painel de ferramentas (32×32). */
function paintToolBench() {
  const s = emptySprite(32, 32, '');
  const OUT = '#12151C';
  // Painel perfurado superior (pegboard)
  paintRect(s, 3, 2, 26, 11, '#334155');
  paintHLine(s, 2, 29, 1, OUT);
  paintVLine(s, 2, 2, 12, OUT);
  paintVLine(s, 29, 2, 12, OUT);
  // Chaves penduradas no painel
  paintVLine(s, 6, 4, 10, '#CBD5E1'); setPx(s, 5, 4, '#CBD5E1'); setPx(s, 7, 4, '#CBD5E1');
  paintVLine(s, 10, 5, 10, '#94A3B8'); setPx(s, 9, 5, '#94A3B8'); setPx(s, 11, 5, '#94A3B8');
  paintVLine(s, 15, 4, 10, '#EF4444'); paintVLine(s, 15, 4, 6, '#CBD5E1'); // chave de fenda
  paintVLine(s, 19, 4, 10, '#FACC15'); paintVLine(s, 19, 4, 6, '#CBD5E1');
  paintRect(s, 23, 5, 4, 2, '#64748B'); paintVLine(s, 25, 7, 11, '#92400E'); // martelo
  // Tampo da bancada (madeira industrial + borda de aço)
  paintRect(s, 2, 13, 28, 4, '#B47B44');
  paintHLine(s, 2, 29, 13, '#D69E66');
  paintHLine(s, 2, 29, 16, '#7C4F24');
  paintHLine(s, 1, 30, 12, OUT);
  paintHLine(s, 1, 30, 17, OUT);
  // Morsa azul no canto direito do tampo
  paintRect(s, 23, 10, 5, 3, '#2563EB');
  paintHLine(s, 24, 27, 10, '#60A5FA');
  paintHLine(s, 22, 28, 12, '#CBD5E1');
  // Gaveteiro vermelho profissional (esquerda) + prateleira (direita)
  paintRect(s, 3, 18, 14, 12, '#C93026');
  paintVLine(s, 2, 18, 30, OUT);
  paintVLine(s, 17, 18, 30, OUT);
  for (const gy of [19, 23, 27]) {
    paintHLine(s, 4, 15, gy, '#991B1B');
    paintHLine(s, 7, 12, gy + 1, '#E2E8F0'); // puxador cromado
  }
  // Lado direito: pés metálicos + prateleira inferior com galão de óleo
  paintRect(s, 18, 18, 10, 12, '#1E293B');
  paintRect(s, 18, 25, 10, 2, '#64748B');
  paintRect(s, 21, 20, 4, 5, '#EAB308'); // galão de óleo
  setPx(s, 22, 19, '#DC2626');
  paintVLine(s, 28, 18, 30, '#475569');
  paintVLine(s, 29, 18, 30, OUT);
  paintHLine(s, 2, 29, 30, OUT);
  return s;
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
  const sprites = {};
  const catalog = [];
  const notes = [
    'Sprites pixel-art originais 16-bit do Autocenter (6 veículos em 3 silhuetas, elevador hidráulico de 2 colunas, pilha de pneus e bancada de ferramentas).',
  ];

  sprites.AC_LIFT_STATIC = paintAutomotiveLiftBase();
  catalog.push({
    id: 'AC_LIFT_STATIC',
    label: 'Elevador Automotivo (Pórtico e Base)',
    category: 'decor',
    width: 80,
    height: 48,
    footprintW: 5,
    footprintH: 3,
    isDesk: false,
    backgroundTiles: 3,
  });

  sprites.AC_LIFT_POST_L = paintAutomotiveLiftPost('left');
  catalog.push({
    id: 'AC_LIFT_POST_L',
    label: 'Coluna Hidráulica Esquerda',
    category: 'decor',
    width: 16,
    height: 48,
    footprintW: 1,
    footprintH: 3,
    isDesk: false,
    backgroundTiles: 2,
  });

  sprites.AC_LIFT_POST_R = paintAutomotiveLiftPost('right');
  catalog.push({
    id: 'AC_LIFT_POST_R',
    label: 'Coluna Hidráulica Direita',
    category: 'decor',
    width: 16,
    height: 48,
    footprintW: 1,
    footprintH: 3,
    isDesk: false,
    backgroundTiles: 2,
  });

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

  for (const meta of CAR_PALETTES) {
    sprites[meta.id] = paintCar(meta);
    catalog.push(catalogCar(meta.id, meta.label, 48, 32, 3, 2));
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
