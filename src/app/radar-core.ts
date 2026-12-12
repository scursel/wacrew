/**
 * Núcleo puro do radar de sem-resposta: decide quem está aguardando resposta.
 * Sem I/O e sem relógio próprio — o Radar (loop) injeta. O cálculo alimenta
 * os selos do painel; nenhum resumo é enviado ao WhatsApp.
 */

export interface RadarConfig {
  ativo: boolean;
  /** "YYYY-MM-DD" — chat cuja última atividade é ANTERIOR fica de fora (dormente). */
  dataCorte: string | null;
  prazoMinimoMin: number;
  intervaloMin: number;
}

export const RADAR_DEFAULTS: RadarConfig = {
  ativo: false,
  dataCorte: null,
  prazoMinimoMin: 120,
  intervaloMin: 15,
};

export interface EntradaRadar {
  slug: string;
  nome: string;
  ultimaMsg: { fromMe: boolean; timestampMs: number } | null;
  lastActivityMs: number | null;
  muted: boolean;
}

export interface Pendencia {
  slug: string;
  nome: string;
  desdeIso: string;
  horas: number;
}

const H_MS = 60 * 60_000;

/** Pendência = última mensagem é do CLIENTE, espera ≥ prazo, chat vivo e não silenciado. */
export function calcularPendencias(
  entradas: EntradaRadar[],
  agoraMs: number,
  config: RadarConfig,
): Pendencia[] {
  if (!config.ativo) return [];
  const corteMs = config.dataCorte ? Date.parse(config.dataCorte) : null;
  const out: Pendencia[] = [];
  for (const e of entradas) {
    if (e.muted || !e.ultimaMsg || e.ultimaMsg.fromMe) continue;
    const esperaMs = agoraMs - e.ultimaMsg.timestampMs;
    if (esperaMs < config.prazoMinimoMin * 60_000) continue;
    const atividadeMs = Math.max(e.ultimaMsg.timestampMs, e.lastActivityMs ?? 0);
    if (corteMs !== null && !Number.isNaN(corteMs) && atividadeMs < corteMs) continue;
    out.push({
      slug: e.slug,
      nome: e.nome,
      desdeIso: new Date(e.ultimaMsg.timestampMs).toISOString(),
      horas: Math.floor(esperaMs / H_MS),
    });
  }
  return out.sort((a, b) => b.horas - a.horas);
}

/** Nome legível = tem letra e não é o placeholder de captura ("desconhecido"). */
export function ehNomeLegivel(s: string | null | undefined): boolean {
  if (!s || !/\p{L}/u.test(s)) return false;
  return s.trim().toLowerCase() !== 'desconhecido';
}

/** Formata dígitos como telefone: BR (55…) vira +55 DD XXXXX-XXXX; resto, +digitos. */
export function formatarFone(digits: string): string {
  const m = /^55(\d{2})(\d{4,5})(\d{4})$/.exec(digits);
  if (m) return `+55 ${m[1]} ${m[2]}-${m[3]}`;
  return `+${digits}`;
}
