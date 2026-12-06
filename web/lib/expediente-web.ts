import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  calcularEsperaComercialMs,
  type DiaSemana,
  EXPEDIENTE_PADRAO,
  type ExpedienteWebConfig,
} from './expediente-comum';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';

export {
  calcularEsperaComercialMs,
  type DiaSemana,
  EXPEDIENTE_PADRAO,
  type ExpedienteWebConfig,
};

const DIAS_VALIDOS = new Set<DiaSemana>(['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab']);
const RE_HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function arquivoExpediente(dataDir = DATA_DIR) {
  return join(dataDir, 'expediente.json');
}

function validarTimezone(tz: string): string {
  const limpo = tz.trim() || 'America/Sao_Paulo';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: limpo });
  } catch {
    throw new Error(`Fuso horário IANA inválido: "${limpo}"`);
  }
  return limpo;
}

function validarDias(dias: unknown): Partial<Record<DiaSemana, [string, string]>> {
  if (!dias || typeof dias !== 'object' || Array.isArray(dias)) {
    throw new Error('dias deve ser um objeto');
  }
  const limpo: Partial<Record<DiaSemana, [string, string]>> = {};
  for (const [k, v] of Object.entries(dias as Record<string, unknown>)) {
    if (!DIAS_VALIDOS.has(k as DiaSemana)) continue;
    if (v === null || v === undefined) continue;
    if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'string' || typeof v[1] !== 'string') {
      throw new Error(`Faixa inválida para "${k}"`);
    }
    const abre = v[0].trim();
    const fecha = v[1].trim();
    if (!RE_HHMM.test(abre) || !RE_HHMM.test(fecha)) {
      throw new Error(`Horário inválido em "${k}" (use HH:MM)`);
    }
    if (abre >= fecha) {
      throw new Error(`Em "${k}", o horário de abertura (${abre}) precisa ser anterior ao fechamento (${fecha})`);
    }
    limpo[k as DiaSemana] = [abre, fecha];
  }
  return limpo;
}

function normalizarExpediente(raw: unknown): ExpedienteWebConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('expediente inválido');
  const parsed = raw as Partial<ExpedienteWebConfig>;
  return {
    ...EXPEDIENTE_PADRAO,
    ...parsed,
    dias: parsed.dias && typeof parsed.dias === 'object' ? parsed.dias : EXPEDIENTE_PADRAO.dias,
  };
}

export async function lerExpedienteWeb(dataDir = DATA_DIR): Promise<ExpedienteWebConfig> {
  try {
    return normalizarExpediente(JSON.parse(await readFile(arquivoExpediente(dataDir), 'utf8')));
  } catch {
    return EXPEDIENTE_PADRAO;
  }
}

export async function salvarExpedienteWeb(
  cfg: Partial<ExpedienteWebConfig>,
  dataDir = DATA_DIR,
): Promise<ExpedienteWebConfig> {
  return alterarJsonAtomico<ExpedienteWebConfig>(
    arquivoExpediente(dataDir),
    EXPEDIENTE_PADRAO,
    (atual) => {
      const timezone = validarTimezone(cfg.timezone ?? atual.timezone);
      const dias = cfg.dias !== undefined ? validarDias(cfg.dias) : atual.dias;
      return {
        ...atual,
        ...cfg,
        ativo: typeof cfg.ativo === 'boolean' ? cfg.ativo : atual.ativo,
        segurarEnvios: typeof cfg.segurarEnvios === 'boolean' ? cfg.segurarEnvios : atual.segurarEnvios,
        timezone,
        dias,
      };
    },
    { normalizar: normalizarExpediente },
  );
}
