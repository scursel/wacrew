import type { EscritorioTema } from '@/lib/escritorio-tema-cliente';

export interface AreaZoneLabel {
  id: string;
  label: string;
  col: number;
  row: number;
  color: string;
}

/** Rótulos do mundo exterior (tema SaaS loft). */
export const AREA_ZONES_SAAS: AreaZoneLabel[] = [
  { id: 'vila-norte', label: '☀️ Horizonte & Parque Norte', col: 25, row: -4.2, color: '#fef08a' },
  { id: 'riacho-oeste', label: '🌊 Riacho & Bosque Oeste', col: -6.5, row: 17, color: '#7dd3fc' },
  { id: 'deck-leste', label: '☂️ Jardim & Pátio Leste', col: 55.5, row: 12, color: '#fcd34d' },
  { id: 'praca-sul', label: '🌳 Alameda & Parque Sul', col: 25, row: 38.5, color: '#86efac' },
];

/** Salas do layout Autocenter V5 (50×36) — alinhado a `gerar-escritorio-autocenter.cjs`. */
export const AREA_ZONES_AUTOCENTER: AreaZoneLabel[] = [
  { id: 'ac-recepcao', label: '🛎️ Recepção', col: 24, row: 5, color: '#fde68a' },
  { id: 'ac-vendas', label: '🤝 Vendas', col: 11, row: 17, color: '#93c5fd' },
  { id: 'ac-financeiro', label: '💳 Financeiro', col: 17, row: 29, color: '#a7f3d0' },
  { id: 'ac-outros', label: '📋 Outros', col: 5, row: 29, color: '#fcd34d' },
  { id: 'ac-oficina', label: '🔧 Oficina (restrita)', col: 37, row: 23, color: '#fca5a5' },
  { id: 'ac-saida', label: '🚪 Entrada / Saída', col: 21, row: 33.5, color: '#e2e8f0' },
];

export function areaZonesParaTema(tema: EscritorioTema): AreaZoneLabel[] {
  return tema === 'autocenter' ? AREA_ZONES_AUTOCENTER : AREA_ZONES_SAAS;
}