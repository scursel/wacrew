import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR } from '../paths';
import { alterarJsonAtomico, writeJsonAtomic } from '../json-store';

export interface Departamento {
  id: string;
  nome: string;
  descricao: string;
  membros: string[];
  roundRobin?: boolean;
  /** Meta de primeira resposta do cliente, em minutos de expediente; ausente = sem meta de SLA. */
  metaPrimeiraRespostaMin?: number;
}
export function departamentosFile(): string { return join(DATA_DIR, '.equipe', 'departamentos.json'); }
function valido(x: unknown): x is Departamento {
  if (!x || typeof x !== 'object') return false;
  const d = x as Departamento;
  return (
    typeof d.id === 'string' &&
    typeof d.nome === 'string' &&
    typeof d.descricao === 'string' &&
    Array.isArray(d.membros) &&
    d.membros.every((m) => typeof m === 'string') &&
    (d.metaPrimeiraRespostaMin === undefined ||
      (typeof d.metaPrimeiraRespostaMin === 'number' && Number.isFinite(d.metaPrimeiraRespostaMin) && d.metaPrimeiraRespostaMin > 0))
  );
}
async function lerStrict(): Promise<Departamento[]> {
  try { const x: unknown = JSON.parse(await readFile(departamentosFile(), 'utf8')); if (!Array.isArray(x) || !x.every(valido)) throw new Error('inválido'); return x; }
  catch (e) { if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return []; throw new Error('arquivo de departamentos ilegível — corrija antes de alterar'); }
}
export async function lerDepartamentos(): Promise<Departamento[]> { try { return await lerStrict(); } catch { return []; } }
let fila: Promise<unknown> = Promise.resolve();
export function alterarDepartamentos<T>(fn: (l: Departamento[]) => T | Promise<T>): Promise<T> {
  const passo = fila.then(async () => { const lista = await lerStrict(); const resultado = await fn(lista); await writeJsonAtomic(departamentosFile(), lista); return resultado; });
  fila = passo.catch(() => {}); return passo;
}
export function departamentosDe(lista: Departamento[], login: string): string[] { return lista.filter((d) => d.membros.includes(login)).map((d) => d.id); }
export interface ConfigDono {
  nomeDono: string;
  assinarMensagens: boolean;
  /** CSAT na resolução (F7): opt-in do dono; desligado = comportamento atual. */
  csatAtivo: boolean;
  /** Nota (1–5) até a qual a avaliação baixa alerta o gestor. Default 2. */
  csatNotaBaixaMax: number;
}

const CORTE_CSAT_PADRAO = 2;

function corteCsatValido(valor: unknown): number {
  const n = typeof valor === 'number' ? Math.round(valor) : Number.NaN;
  return Number.isFinite(n) && n >= 1 && n <= 5 ? n : CORTE_CSAT_PADRAO;
}

const configFile = () => join(DATA_DIR, '.equipe', 'config.json');

export async function lerConfigDono(): Promise<ConfigDono> {
  const padrao = process.env.PANEL_USER ?? 'Operador';
  try {
    const x = JSON.parse(await readFile(configFile(), 'utf8')) as { nomeDono?: unknown; assinarMensagens?: unknown; csatAtivo?: unknown; csatNotaBaixaMax?: unknown };
    return {
      nomeDono: typeof x.nomeDono === 'string' && x.nomeDono.trim() ? x.nomeDono.trim() : padrao,
      assinarMensagens: x.assinarMensagens === true,
      csatAtivo: x.csatAtivo === true,
      csatNotaBaixaMax: corteCsatValido(x.csatNotaBaixaMax),
    };
  } catch {
    return { nomeDono: padrao, assinarMensagens: false, csatAtivo: false, csatNotaBaixaMax: CORTE_CSAT_PADRAO };
  }
}

export async function lerNomeDono(): Promise<string> {
  return (await lerConfigDono()).nomeDono;
}

export async function gravarConfigDono(patch: {
  nomeDono?: string;
  assinarMensagens?: boolean;
  csatAtivo?: boolean;
  csatNotaBaixaMax?: number;
}): Promise<void> {
  if (patch.csatNotaBaixaMax !== undefined) {
    const n = Math.round(patch.csatNotaBaixaMax);
    if (!Number.isFinite(n) || n < 1 || n > 5) throw new Error('a nota de corte da avaliação deve ser de 1 a 5');
  }
  await alterarJsonAtomico<{
    nomeDono?: string;
    assinarMensagens?: boolean;
    csatAtivo?: boolean;
    csatNotaBaixaMax?: number;
  }>(configFile(), {}, (atual) => {
    if (!atual || typeof atual !== 'object' || Array.isArray(atual)) throw new Error('config do dono inválida');
    return {
      nomeDono: patch.nomeDono !== undefined ? patch.nomeDono.trim() : (typeof atual.nomeDono === 'string' ? atual.nomeDono : ''),
      assinarMensagens: patch.assinarMensagens !== undefined ? patch.assinarMensagens : atual.assinarMensagens === true,
      csatAtivo: patch.csatAtivo !== undefined ? patch.csatAtivo : atual.csatAtivo === true,
      csatNotaBaixaMax:
        patch.csatNotaBaixaMax !== undefined ? Math.round(patch.csatNotaBaixaMax) : corteCsatValido(atual.csatNotaBaixaMax),
    };
  });
}

export async function gravarNomeDono(nome: string): Promise<void> {
  await gravarConfigDono({ nomeDono: nome });
}
