/**
 * Utilitários de SLA / urgência para a caixa de entrada.
 *
 * Faixas de tempo de espera (crescentes em urgência):
 *   fresh   — < 1 h   → fg-faint (zero pressão)
 *   mild    — 1–4 h   → fg-dim   (atenção leve)
 *   warm    — 4–24 h  → accent-2 (urgência média — amber)
 *   hot     — > 24 h  → danger   (urgência alta — vermelho)
 *
 * Design: ember raro, mono, hairline — sem semáforo gritante.
 * Menções têm prioridade de exibição mas urgência baseada no mesmo waitingMs.
 */

export type SlaBand = "fresh" | "mild" | "warm" | "hot";

export interface SlaInfo {
  /** Timestamp ISO da 1ª mensagem do cliente ainda não respondida. */
  waitingSince: string;
  /** Milissegundos de espera (agora − waitingSince). */
  waitingMs: number;
  /** Faixa de urgência. */
  band: SlaBand;
  /** Rótulo legível em pt-BR: "há 3h", "há 2 dias". */
  label: string;
}

const MS_1H = 60 * 60 * 1000;
const MS_4H = 4 * MS_1H;
const MS_24H = 24 * MS_1H;

export function getBand(waitingMs: number): SlaBand {
  if (waitingMs < MS_1H) return "fresh";
  if (waitingMs < MS_4H) return "mild";
  if (waitingMs < MS_24H) return "warm";
  return "hot";
}

/**
 * Rótulo relativo em pt-BR para o tempo de espera.
 * Calculado server-side a partir de `now` passado como parâmetro para
 * evitar hydration mismatch (não usa Date.now() no render client).
 */
export function relativeLabel(waitingMs: number): string {
  const mins = Math.floor(waitingMs / 60_000);
  if (mins < 1) return "agora";
  if (mins < 60) return `há ${mins}min`;
  const hours = Math.floor(waitingMs / MS_1H);
  if (hours < 24) return `há ${hours}h`;
  const days = Math.floor(waitingMs / MS_24H);
  if (days === 1) return "há 1 dia";
  return `há ${days} dias`;
}

/** Cor do rótulo de urgência por faixa, na mesma régua do anel de espera (âmbar até 4 h, vermelho depois). */
export const BAND_LABEL_CLASS: Record<SlaBand, string> = {
  fresh: "text-fg-faint",
  mild:  "text-warn",
  warm:  "text-danger",
  hot:   "font-semibold text-danger",
};

/** Cor da borda esquerda de urgência (fio hairline). */
export const BAND_BORDER_CLASS: Record<SlaBand, string> = {
  fresh: "border-l-line",
  mild:  "border-l-warn-mark",
  warm:  "border-l-[color:color-mix(in_oklab,var(--color-danger)_40%,transparent)]",
  hot:   "border-l-[color:color-mix(in_oklab,var(--color-danger)_55%,transparent)]",
};

import { calcularEsperaComercialMs, type ExpedienteWebConfig } from './expediente-comum';

/**
 * Constrói SlaInfo a partir de um timestamp ISO (waitingSince já calculado)
 * e do `now` atual (passado como parâmetro para consistência server-side).
 */
export function buildSlaInfo(waitingSince: string, now: number): SlaInfo {
  const waitingMs = Math.max(0, now - new Date(waitingSince).getTime());
  const band = getBand(waitingMs);
  const label = relativeLabel(waitingMs);
  return { waitingSince, waitingMs, band, label };
}

/**
 * Variante ciente de horário comercial: usa o tempo decorrido dentro do expediente
 * quando `cfg.ativo` estiver ligado.
 */
export function buildSlaInfoComercial(
  waitingSince: string,
  now: number,
  cfg?: ExpedienteWebConfig | null,
): SlaInfo {
  const waitingMs = cfg?.ativo
    ? calcularEsperaComercialMs(waitingSince, now, cfg)
    : Math.max(0, now - new Date(waitingSince).getTime());
  const band = getBand(waitingMs);
  const label = relativeLabel(waitingMs);
  return { waitingSince, waitingMs, band, label };
}

/**
 * Contagem de itens por faixa.
 */
export function countByBand(items: Array<{ band: SlaBand }>): Record<SlaBand, number> {
  const counts: Record<SlaBand, number> = { fresh: 0, mild: 0, warm: 0, hot: 0 };
  for (const item of items) {
    counts[item.band]++;
  }
  return counts;
}

/**
 * Conversa parada há mais que isto não conta como "aguardando resposta":
 * é histórico morto (ex.: DMs antigas do history sync), não fila de trabalho.
 */
export const SLA_MAX_IDADE_MS = 30 * MS_24H;

/** true se um tempo de espera ainda representa cliente aguardando de verdade. */
export function aguardandoValido(waitingMs: number): boolean {
  return waitingMs <= SLA_MAX_IDADE_MS;
}

// ── SLA de primeira resposta por departamento (meta em minutos de expediente) ─

export type NivelSla = 'ok' | 'alerta80' | 'estourada';

export interface AvaliacaoSla {
  /** Espera dentro do expediente (corrida quando o expediente está desligado). */
  esperaComercialMs: number;
  /** % da meta consumida; null sem meta definida. */
  pct: number | null;
  nivel: NivelSla;
}

/**
 * Quanto da meta de primeira resposta já foi consumido: a espera comercial
 * (só corre dentro da faixa do expediente) contra a meta do departamento.
 * ≥80% pede atenção, ≥100% estourou. Sem meta, pct é null e o nível é 'ok'.
 */
export function avaliarSlaPrimeiraResposta(
  waitingSince: string,
  agoraMs: number,
  cfg: ExpedienteWebConfig | null | undefined,
  metaMin?: number | null,
): AvaliacaoSla {
  const esperaComercialMs = buildSlaInfoComercial(waitingSince, agoraMs, cfg).waitingMs;
  if (metaMin === null || metaMin === undefined || !(metaMin > 0)) {
    return { esperaComercialMs, pct: null, nivel: 'ok' };
  }
  const pct = (esperaComercialMs / (metaMin * 60_000)) * 100;
  return {
    esperaComercialMs,
    pct,
    nivel: pct >= 100 ? 'estourada' : pct >= 80 ? 'alerta80' : 'ok',
  };
}
