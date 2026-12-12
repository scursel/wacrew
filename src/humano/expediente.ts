/**
 * Versão mínima (e independente) da lógica de expediente do
 * `scripts/lib/expediente.ts` — reimplementada aqui porque `scripts/` fica
 * fora do `rootDir`/`include` do tsconfig (src) e importar de lá quebraria o
 * `tsc`. Só o suficiente pra decidir dentro/fora; NUNCA lança (falha vira
 * "dentro do expediente", ou seja, sem duplicar o multiplicador de leitura).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

type DiaSemana = 'dom' | 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab';

export interface ExpedienteConfig {
  ativo: boolean;
  timezone: string;
  dias: Partial<Record<DiaSemana, [string, string]>>;
  recado_dentro: string;
  recado_fora: string;
  /** Represa entregas até a próxima abertura (default false = só atrasa). */
  segurarEnvios?: boolean;
  /** available/unavailable em volta da entrega (default true). */
  presencaCoerente?: boolean;
  /** Mensagem de ausência fora do horário (Feature 3); default false = não avisa ninguém. */
  avisoAtivo?: boolean;
  /** Boas-vindas dentro do horário com `recado_dentro`; default false. */
  avisoBoasVindas?: boolean;
}

const DIAS_ORDEM: DiaSemana[] = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

const DIA_POR_WEEKDAY: Record<string, DiaSemana> = {
  Sun: 'dom',
  Mon: 'seg',
  Tue: 'ter',
  Wed: 'qua',
  Thu: 'qui',
  Fri: 'sex',
  Sat: 'sab',
};

function hhmmEmMin(s: string): number {
  const [h, m] = s.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/** True se `agora` (no fuso de `cfg`) cai FORA da faixa configurada pro dia. Fuso inválido → false (não bloqueia). */
export function foraDaFaixa(agora: Date, cfg: ExpedienteConfig): boolean {
  let parts: Intl.DateTimeFormatPart[];
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: cfg.timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    parts = fmt.formatToParts(agora);
  } catch {
    return false;
  }
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
  let hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  if (hh === 24) hh = 0; // Intl pode devolver '24' à meia-noite em alguns ambientes
  const dia = DIA_POR_WEEKDAY[wd] ?? 'dom';
  const minutos = hh * 60 + mm;

  const faixa = cfg.dias[dia];
  if (!faixa || faixa.length !== 2) return true;
  const abre = hhmmEmMin(faixa[0]);
  const fecha = hhmmEmMin(faixa[1]);
  return !(minutos >= abre && minutos < fecha);
}

function isExpedienteConfig(v: unknown): v is ExpedienteConfig {
  if (!v || typeof v !== 'object') return false;
  const c = v as Record<string, unknown>;
  return (
    typeof c.ativo === 'boolean' &&
    typeof c.timezone === 'string' &&
    typeof c.dias === 'object' &&
    c.dias !== null
  );
}

/** Hora (0–23) e dia da semana (0 = domingo) de `agora` no fuso. Fuso inválido → UTC. */
export function horaLocal(agora: Date, timezone: string): { hora: number; diaSemana: number } {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      hour12: false,
    }).formatToParts(agora);
    let hora = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    if (hora === 24) hora = 0;
    const wd = parts.find((p) => p.type === 'weekday')?.value ?? 'Sun';
    return { hora, diaSemana: DIAS_ORDEM.indexOf(DIA_POR_WEEKDAY[wd] ?? 'dom') };
  } catch {
    return { hora: agora.getUTCHours(), diaSemana: agora.getUTCDay() };
  }
}

/** Offset (ms) do fuso em `instante`: local − UTC. Fuso inválido → 0 (UTC). */
function offsetMs(instante: Date, timezone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(instante);
  } catch {
    return 0;
  }
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const h = g('hour') === 24 ? 0 : g('hour');
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), h, g('minute'), g('second'));
  return asUtc - Math.floor(instante.getTime() / 1000) * 1000;
}

/**
 * Próximo instante em que o expediente abre, ou null se `agora` já está dentro
 * (ou nenhum dia configurado nos próximos 7). Caminha dia a dia no fuso.
 */
export function proximaAbertura(agora: Date, cfg: ExpedienteConfig): Date | null {
  if (!foraDaFaixa(agora, cfg)) return null;
  for (let d = 0; d < 8; d++) {
    const ref = new Date(agora.getTime() + d * 86_400_000);
    const off = offsetMs(ref, cfg.timezone);
    const local = new Date(ref.getTime() + off);
    const dia = DIAS_ORDEM[local.getUTCDay()] ?? 'dom';
    const faixa = cfg.dias[dia];
    if (!faixa) continue;
    const [hh, mm] = faixa[0].split(':').map(Number);
    const abertura = new Date(
      Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hh ?? 0, mm ?? 0) -
        off,
    );
    if (abertura.getTime() > agora.getTime()) return abertura;
  }
  return null;
}

/**
 * Minutos úteis (dentro da faixa do expediente) entre dois instantes —
 * espelho de `calcularEsperaComercialMs` do painel (`web/lib/expediente-comum.ts`):
 * sem expediente ativo, conta o tempo corrido. Janela máxima de 30 dias.
 */
export function minutosUteisEntre(inicioMs: number, fimMs: number, cfg: ExpedienteConfig): number {
  if (!Number.isFinite(inicioMs) || fimMs <= inicioMs) return 0;
  if (!cfg.ativo) return (fimMs - inicioMs) / 60_000;
  const MAX_JANELA_MS = 30 * 24 * 60 * 60_000;
  const start = Math.max(inicioMs, fimMs - MAX_JANELA_MS);
  const stepMs = fimMs - start <= 2 * 60 * 60_000 ? 60_000 : 5 * 60_000;
  let acumuladoMs = 0;
  for (let t = start; t < fimMs; t += stepMs) {
    const fatia = Math.min(stepMs, fimMs - t);
    if (!cfg.timezone || foraDaFaixa(new Date(t), cfg)) continue;
    acumuladoMs += fatia;
  }
  return acumuladoMs / 60_000;
}

/**
 * Config crua (validada) ou null: arquivo ausente/inválido. Nunca lança.
 * F7: `WAC_EXPEDIENTE_FILE` (injetado pelo supervisor) aponta para o
 * expediente GLOBAL do painel — vale para todas as linhas. Sem a env, o
 * `<dataDir>/expediente.json` de sempre (1 linha byte-idêntica).
 */
export async function lerExpediente(
  dataDir: string,
  arquivo: string = process.env.WAC_EXPEDIENTE_FILE?.trim() || join(dataDir, 'expediente.json'),
): Promise<ExpedienteConfig | null> {
  try {
    const cfg: unknown = JSON.parse(await readFile(arquivo, 'utf8'));
    return isExpedienteConfig(cfg) ? cfg : null;
  } catch {
    return null;
  }
}

/**
 * True se, agora, o chat está fora do expediente configurado em
 * `<dataDir>/expediente.json`. Arquivo ausente, JSON inválido ou
 * `ativo !== true` → false (nunca lança).
 */
export async function foraDoExpediente(
  dataDir: string,
  agora: Date = new Date(),
  arquivo?: string,
): Promise<boolean> {
  const cfg = await lerExpediente(dataDir, arquivo);
  if (!cfg || cfg.ativo !== true) return false;
  return foraDaFaixa(agora, cfg);
}
