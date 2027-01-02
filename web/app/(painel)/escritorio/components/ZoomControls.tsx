import { ZOOM_DEFAULT_DPR_FACTOR, ZOOM_MAX } from '../constants';

interface ZoomControlsProps {
  zoom: number;
  minZoom: number;
  onZoomChange: (zoom: number) => void;
  onCenterPlayer?: () => void;
  onFitMap?: () => void;
}

export function ZoomControls({
  zoom,
  minZoom,
  onZoomChange,
  onCenterPlayer,
  onFitMap,
}: ZoomControlsProps) {
  const minDisabled = zoom <= minZoom;
  const maxDisabled = zoom >= ZOOM_MAX;

  return (
    <>
      <span className="sr-only" role="status">Zoom {zoom}x</span>
      <div
        role="group"
        aria-label="Controles de câmera e zoom do mapa"
        style={{
          position: 'absolute',
          zIndex: 'var(--pixel-controls-z)',
        }}
        className="right-3 bottom-3 flex items-center gap-1 rounded-lg border border-white/20 bg-[#132337]/95 p-1 shadow-lg sm:top-3 sm:bottom-auto sm:flex-col"
      >
        <button
          type="button"
          onClick={() => onZoomChange(Math.floor(zoom) + 1)}
          disabled={maxDisabled}
          aria-label="Aumentar zoom (Ctrl + Scroll)"
          title="Aumentar zoom (Ctrl + Scroll)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-95 disabled:pointer-events-none disabled:opacity-35"
        >
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <line
              x1="9"
              y1="3.5"
              x2="9"
              y2="14.5"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
            <line
              x1="3.5"
              y1="9"
              x2="14.5"
              y2="9"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => onZoomChange(ZOOM_DEFAULT_DPR_FACTOR)}
          aria-label={`Zoom atual ${zoom}x. Clique para restaurar zoom padrão (${ZOOM_DEFAULT_DPR_FACTOR}x)`}
          title={`Restaurar zoom padrão (${ZOOM_DEFAULT_DPR_FACTOR}x)`}
          className="flex h-6 min-w-8 items-center justify-center rounded-md font-mono text-[11px] font-bold tabular-nums text-white/75 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
        >
          {zoom}x
        </button>

        <button
          type="button"
          onClick={() => onZoomChange(Math.ceil(zoom) - 1)}
          disabled={minDisabled}
          aria-label="Diminuir zoom (Ctrl + Scroll)"
          title="Diminuir zoom (Ctrl + Scroll)"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-white/90 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-95 disabled:pointer-events-none disabled:opacity-35"
        >
          <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <line
              x1="3.5"
              y1="9"
              x2="14.5"
              y2="9"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        </button>

        {(onFitMap || onCenterPlayer) && (
          <div className="h-5 w-px bg-white/15 sm:my-0.5 sm:h-px sm:w-5" aria-hidden="true" />
        )}

        {onFitMap && (
          <button
            type="button"
            onClick={onFitMap}
            aria-label="Enquadrar planta completa do Autocenter"
            title="Ver planta completa"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-white/80 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-95"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
            </svg>
          </button>
        )}

        {onCenterPlayer && (
          <button
            type="button"
            onClick={onCenterPlayer}
            aria-label="Centralizar câmera no seu personagem"
            title="Centralizar câmera em Você"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-blue-300 transition-colors hover:bg-blue-500/20 hover:text-blue-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 active:scale-95"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M12 2v3m0 14v3M2 12h3m14 0h3" />
            </svg>
          </button>
        )}
      </div>
    </>
  );
}
