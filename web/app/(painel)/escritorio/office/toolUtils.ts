import { ZOOM_DEFAULT_DPR_FACTOR, ZOOM_MIN_PLANTA } from '../constants';
import { TILE_SIZE, type OfficeLayout } from './types';

/** Map status prefixes back to tool names for animation selection */
export const STATUS_TO_TOOL: Record<string, string> = {
  Reading: 'Read',
  Searching: 'Grep',
  Globbing: 'Glob',
  Fetching: 'WebFetch',
  'Searching web': 'WebSearch',
  Writing: 'Write',
  Editing: 'Edit',
  Running: 'Bash',
  Task: 'Task',
};

export function extractToolName(status: string): string | null {
  for (const [prefix, tool] of Object.entries(STATUS_TO_TOOL)) {
    if (status.startsWith(prefix)) return tool;
  }
  const first = status.split(/[\s:]/)[0];
  return first || null;
}

/** Oito subdivisões mantêm o piso de 16 px e o personagem de 24 px em pixels inteiros. */
export function zoomParaPlanta(
  area: Pick<DOMRect, 'width' | 'height'>,
  layout: Pick<OfficeLayout, 'cols' | 'rows'>,
  dpr: number,
): number {
  const fit = Math.min(
    (area.width - 24) / (layout.cols * TILE_SIZE),
    (area.height - 94) / (layout.rows * TILE_SIZE),
  );
  const zoom = Math.min(fit, ZOOM_DEFAULT_DPR_FACTOR) * dpr;
  const passos = zoom < 1 ? 8 : 4;
  return Math.max(ZOOM_MIN_PLANTA, Math.floor(zoom * passos) / passos);
}
