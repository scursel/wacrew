'use client';

import type { ZoneOccupancyBadge } from './AreaLabelsOverlay';

export interface ZoneCameraTarget {
  id: string;
  label: string;
  color: string;
  col: number;
  row: number;
  areaId?: string;
}

export const AUTOCENTER_ZONE_TARGETS: readonly ZoneCameraTarget[] = [
  { id: 'recepcao', label: 'Recepção', color: '#fde68a', col: 12.5, row: 5.5, areaId: 'ac-recepcao' },
  { id: 'vendas', label: 'Vendas e Peças', color: '#93c5fd', col: 37, row: 5.5, areaId: 'ac-vendas' },
  { id: 'financeiro', label: 'Financeiro', color: '#a7f3d0', col: 9, row: 18, areaId: 'ac-financeiro' },
  { id: 'oficina', label: 'Oficina', color: '#fca5a5', col: 38, row: 23, areaId: 'ac-oficina' },
];

interface ZoneQuickNavProps {
  zoneCounts: Record<string, ZoneOccupancyBadge>;
  onFocusZone: (target: ZoneCameraTarget) => void;
  onFitAll: () => void;
}

export function ZoneQuickNav({ zoneCounts, onFocusZone, onFitAll }: ZoneQuickNavProps) {
  return (
    <nav
      aria-label="Navegação rápida por setor do Autocenter"
      style={{
        position: 'absolute',
        top: 12,
        left: 12,
        zIndex: 'var(--pixel-controls-z)',
      }}
      className="hidden max-w-[calc(100%-84px)] flex-wrap items-center gap-1 rounded-xl border border-white/15 bg-[#121420]/90 p-1 shadow-xl backdrop-blur-md sm:flex"
    >
      <button
        type="button"
        onClick={onFitAll}
        title="Ver planta completa do Autocenter"
        className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold text-white/85 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
      >
        <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-white/70" />
        <span>Geral</span>
      </button>

      <div className="h-4 w-px bg-white/15" aria-hidden="true" />

      {AUTOCENTER_ZONE_TARGETS.map((z) => {
        const stats = z.areaId ? zoneCounts[z.areaId] : undefined;
        const total = stats?.total ?? 0;
        const waiting = stats?.waiting ?? 0;

        return (
          <button
            key={z.id}
            type="button"
            onClick={() => onFocusZone(z)}
            title={`Centralizar câmera em ${z.label}`}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ background: z.color }}
            />
            <span>{z.label}</span>
            {total > 0 && (
              <span
                className={`inline-flex items-center gap-1 rounded-full px-1.5 font-mono text-[10px] font-bold tabular-nums ${
                  waiting > 0
                    ? 'bg-red-500/25 text-red-200 ring-1 ring-red-400/40'
                    : 'bg-white/10 text-white/80'
                }`}
              >
                {waiting > 0 && (
                  <span
                    aria-hidden="true"
                    className="pixel-agents-pulse h-1.5 w-1.5 rounded-full bg-red-400"
                  />
                )}
                {total}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}
