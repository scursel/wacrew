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
  { id: 'ac-recepcao', label: 'Recepção', col: 12.5, row: 1, color: '#ffd17a' },
  { id: 'ac-vendas', label: 'Vendas e Peças', col: 37.5, row: 1, color: '#92ccff' },
  { id: 'ac-financeiro', label: 'Financeiro', col: 6, row: 13, color: '#89e8c9' },
  { id: 'ac-outros', label: 'Outros', col: 19.5, row: 18.5, color: '#ffd17a' },
  { id: 'ac-oficina', label: 'Oficina (restrita)', col: 33, row: 13, color: '#ffa18b' },
  { id: 'ac-saida', label: 'Entrada / Saída', col: 25, row: 35.5, color: '#c2eadf' },
];

export function areaZonesParaTema(_tema?: EscritorioTema): AreaZoneLabel[] {
  return AREA_ZONES_AUTOCENTER;
}
