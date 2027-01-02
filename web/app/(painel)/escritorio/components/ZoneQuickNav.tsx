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
  { id: 'oficina', label: 'Oficina', color: '#fca5a5', col: 38, row: 21.5, areaId: 'ac-oficina' },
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
      className="flex max-w-[calc(100%-24px)] items-center gap-1 overflow-x-auto rounded-lg border border-white/20 bg-[#132337]/95 p-1 shadow-lg max-sm:right-3 max-sm:justify-between max-sm:gap-0 sm:max-w-[calc(100%-84px)]"
    >
      <button
        type="button"
        onClick={onFitAll}
        title="Ver planta completa do Autocenter"
        className="inline-flex h-8 items-center gap-1.5 rounded px-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none sm:px-2.5"
      >
        <svg aria-hidden="true" className="hidden sm:block" width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
          <path d="M0 0h5v5H0zM7 0h5v5H7zM0 7h5v5H0zM7 7h5v5H7z" />
        </svg>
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
            className="inline-flex h-8 items-center gap-1.5 rounded px-1.5 text-[11px] font-semibold whitespace-nowrap text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:outline-none sm:px-2.5"
          >
            <span
              aria-hidden="true"
              className="hidden h-2 w-1 shrink-0 rounded-sm sm:block"
              style={{ background: z.color }}
            />
            <span className="sm:hidden">{z.id === 'vendas' ? 'Vendas' : z.label}</span>
            <span className="hidden sm:inline">{z.label}</span>
            {total > 0 && (
              <span
                className={`hidden items-center gap-1 rounded px-1.5 font-mono text-[10px] font-bold tabular-nums sm:inline-flex ${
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
