import { areaZonesParaTema } from '@/lib/escritorio-area-labels';

export interface ZoneOccupancyBadge {
  total: number;
  waiting: number;
}

// Pictogramas de 16×16 na mesma grade dos sprites.
const icons: Record<string, string> = {
  'ac-recepcao': 'M6 2h4v2H9v1h2v1h2v2h1v3H2V8h1V6h2V5h2V4H6zM1 12h14v2H1z',
  'ac-vendas': 'M1 2h14v12H1zM3 4v3h10V4zM6 9v2h4V9z',
  'ac-financeiro': 'M1 3h14v10H1zM3 5v1h10V5zM3 9v2h4V9z',
  'ac-outros': 'M2 3h5v2h7v9H2zM4 7v1h8V7z',
  'ac-oficina': 'M10 1h2v2h-2v2h2V3h3v4h-1v1h-1v1H9v1H8v1H7v1H6v1H5v2H1v-4h2v-1h1V9h1V8h1V7h1V3h1V2h2z',
  'ac-saida': 'M4 1h1v1h1v1h1v1h1v2H6v7H3V6H1V4h1V3h1V2h1zM10 3h3v7h2v2h-1v1h-1v1h-1v1h-1v-1h-1v-1H9v-1H8v-2h2z',
};

export function posicionarPlacas(
  counts: Record<string, ZoneOccupancyBadge>,
  left: number,
  top: number,
  tileSize: number,
) {
  const compact = tileSize < 13;
  const height = compact ? 17 : 23;
  return areaZonesParaTema().map((z) => {
    const stats = counts[z.id];
    const people = stats?.total ?? 0;
    const width = Math.ceil(z.label.length * (compact ? 5.6 : 6.65))
      + (compact ? 23 : 34) + (people ? (compact ? 17 : 23) : 0);
    return {
      ...z, width, height, people, waiting: stats?.waiting ?? 0, compact,
      x: Math.round(left + z.col * tileSize),
      y: Math.round(top + z.row * tileSize - height / 2),
    };
  });
}

export function AreaLabelsOverlay({ placas }: { placas: ReturnType<typeof posicionarPlacas> }) {
  return placas.map(({ id, label, color, x, y, width, height, compact, people, waiting }) => (
    <div
      key={id}
      className="pointer-events-none absolute z-[18] flex items-center justify-center rounded-[3px] border border-[#0f1b2d] bg-[#192c40] font-mono font-bold tracking-[0.04em] whitespace-nowrap text-[#f5f7ee] uppercase select-none"
      style={{
        left: Math.round(x - width / 2), top: y, width, height,
        gap: compact ? 3 : 6,
        fontSize: compact ? 8.5 : 10,
        boxShadow: `0 2px 0 #0b1628, 0 4px 0 #13213936, inset 0 1px #ffffff3b, inset 0 -2px ${color}99`,
      }}
    >
      <svg
        viewBox="0 0 16 16" width={compact ? 10 : 14} height={compact ? 10 : 14}
        aria-hidden="true" fill={color} fillRule="evenodd" shapeRendering="crispEdges"
      >
        <path d={icons[id]} />
      </svg>
      {label}
      {people > 0 && (
        <span
          aria-label={`${people} no setor, ${waiting} aguardando`}
          className="rounded-[2px] px-1 text-center font-bold tabular-nums"
          style={{
            background: waiting ? '#ff8c79' : color,
            color: '#132139',
            minWidth: compact ? 12 : 16,
            lineHeight: compact ? '11px' : '14px',
          }}
        >
          {people}
        </span>
      )}
    </div>
  ));
}
