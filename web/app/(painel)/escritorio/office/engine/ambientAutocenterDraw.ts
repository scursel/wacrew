import type { SnapshotAmbientAutocenter } from '@/lib/escritorio-ambient-autocenter';
import { getCatalogEntry } from '../layout/furnitureCatalog';
import { getCachedSprite } from '../sprites/spriteCache';
import { getCharacterSprites } from '../sprites/spriteData';
import type { Character } from '../types';
import { CharacterState, Direction } from '../types';
import { getCharacterSprite } from './characters';

export interface ZDrawableAmbient {
  zY: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

function mecanicoStub(
  palette: number,
  x: number,
  y: number,
  dir: import('../types').Direction,
  frame: number,
  estado: 'idle' | 'walk',
): Character {
  return {
    id: -8800 - palette,
    state: estado === 'walk' ? CharacterState.WALK : CharacterState.IDLE,
    dir,
    x,
    y,
    tileCol: 0,
    tileRow: 0,
    path: [],
    pathLock: null,
    moveProgress: 0,
    currentTool: null,
    palette,
    hueShift: 0,
    frame,
    frameTimer: 0,
    wanderTimer: 0,
    wanderCount: 0,
    wanderLimit: 3,
    isActive: false,
    seatId: null,
    bubbleType: null,
    bubbleTimer: 0,
    seatTimer: 0,
    isSubagent: false,
    parentAgentId: null,
    matrixEffect: null,
    matrixEffectTimer: 0,
    matrixEffectSeeds: [],
    isLeader: false,
    isPlayerControlled: false,
    autoRun: false,
    toolBubble: null,
    reacaoMensagem: null,
  };
}

/** Empilha drawables de carro e mecânicos decorativos (z-sort com renderScene). */
export function drawablesAmbientAutocenter(
  snapshot: SnapshotAmbientAutocenter,
  offsetX: number,
  offsetY: number,
  zoom: number,
): ZDrawableAmbient[] {
  const out: ZDrawableAmbient[] = [];

  const carEntry = getCatalogEntry(snapshot.carro.variantId);
  if (carEntry) {
    const cached = getCachedSprite(carEntry.sprite, zoom);
    const fx = Math.round(offsetX + snapshot.carro.x * zoom);
    const fy = Math.round(offsetY + snapshot.carro.y * zoom);
    const flipX = snapshot.carro.dir === Direction.LEFT;
    out.push({
      zY: snapshot.carro.zY,
      draw: (ctx) => {
        if (flipX) {
          ctx.save();
          ctx.translate(fx + cached.width, fy);
          ctx.scale(-1, 1);
          ctx.drawImage(cached, 0, 0);
          ctx.restore();
        } else {
          ctx.drawImage(cached, fx, fy);
        }
      },
    });
  }

  for (const m of snapshot.mecanicos) {
    const sprites = getCharacterSprites(m.palette, 0);
    const stub = mecanicoStub(m.palette, m.x, m.y, m.dir, m.frame, m.estado);
    const spriteData = getCharacterSprite(stub, sprites);
    const cached = getCachedSprite(spriteData, zoom);
    const drawX = Math.round(offsetX + m.x * zoom - cached.width / 2);
    const drawY = Math.round(offsetY + m.y * zoom - cached.height);
    const charZY = m.y + 0.5;
    out.push({
      zY: charZY,
      draw: (ctx) => {
        ctx.drawImage(cached, drawX, drawY);
      },
    });
  }

  return out;
}