import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';

export interface AreaZoneLabel {
  id: string;
  label: string;
  col: number;
  row: number;
  color: string;
}

/** Salas do layout Autocenter (50×36). */
export const AREA_ZONES_AUTOCENTER: AreaZoneLabel[] = [
  { id: 'ac-recepcao', label: '🛎️ Recepção', col: 12.5, row: 0.8, color: '#fde68a' },
  { id: 'ac-vendas', label: '🤝 Vendas e Peças', col: 37, row: 0.8, color: '#93c5fd' },
  { id: 'ac-financeiro', label: '💳 Financeiro', col: 9, row: 12.7, color: '#a7f3d0' },
  { id: 'ac-outros', label: '📋 Outros', col: 19.5, row: 18.5, color: '#fcd34d' },
  { id: 'ac-oficina', label: '🔧 Oficina (restrita)', col: 35, row: 12.7, color: '#fca5a5' },
  { id: 'ac-saida', label: '🚪 Entrada / Saída', col: 25, row: 32.5, color: '#e2e8f0' },
];

export function areaZonesParaTema(_tema?: EscritorioTema): AreaZoneLabel[] {
  return AREA_ZONES_AUTOCENTER;
}
