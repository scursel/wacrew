import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Departamento } from './equipe/departamentos';
import { lerDepartamentos } from './equipe/departamentos';
import { DATA_DIR, safeDataPath } from './paths';

export type ZonaAutocenter = 'recepcao' | 'vendas' | 'financeiro' | 'outros' | 'saindo';

export interface AtribuicaoZonaInput {
  responsavel: string | null | undefined;
  departamento: string | null | undefined;
  statusConversa: string;
}

export interface ZonaDeptMap {
  ids: string[];
  nomeMatch: string[];
}

export interface AutocenterZonaConfig {
  vendas: ZonaDeptMap;
  financeiro: ZonaDeptMap;
}

const PADRAO_NOME_MATCH: { vendas: string[]; financeiro: string[] } = {
  vendas: ['venda', 'peca'],
  financeiro: ['finance'],
};

function normalizaNome(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase();
}

function nomeCasa(nome: string, padroes: string[]): boolean {
  const alvo = normalizaNome(nome);
  if (padroes.some((p) => normalizaNome(p) === 'venda') && /\bpos[\s-]*venda/.test(alvo)) {
    const semPosVenda = alvo.replace(/\bpos[\s-]*venda\w*/g, '').trim();
    return padroes.some((p) => semPosVenda.includes(normalizaNome(p)));
  }
  return padroes.some((p) => alvo.includes(normalizaNome(p)));
}

function mapaVazio(): ZonaDeptMap {
  return { ids: [], nomeMatch: [] };
}

function uniq(ids: string[]): string[] {
  return [...new Set(ids.filter((id) => typeof id === 'string' && id.length > 0))];
}

function stringsValidas(x: unknown): string[] {
  if (!Array.isArray(x)) return [];
  return x.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((s) => s.trim());
}

function parseMapaParcial(x: unknown): Partial<ZonaDeptMap> {
  if (!x || typeof x !== 'object') return {};
  const o = x as Record<string, unknown>;
  return {
    ids: o.ids !== undefined ? stringsValidas(o.ids) : undefined,
    nomeMatch: o.nomeMatch !== undefined ? stringsValidas(o.nomeMatch) : undefined,
  };
}

/** Expande `ids` a partir dos nomes dos departamentos e dos padrões configurados. */
export function expandirIdsPorNome(
  deps: Pick<Departamento, 'id' | 'nome'>[],
  cfg: AutocenterZonaConfig,
): AutocenterZonaConfig {
  const vendasIds = [...cfg.vendas.ids];
  const financeiroIds = [...cfg.financeiro.ids];
  for (const d of deps) {
    if (nomeCasa(d.nome, cfg.vendas.nomeMatch)) vendasIds.push(d.id);
    else if (nomeCasa(d.nome, cfg.financeiro.nomeMatch)) financeiroIds.push(d.id);
  }
  return {
    vendas: { ids: uniq(vendasIds), nomeMatch: cfg.vendas.nomeMatch },
    financeiro: { ids: uniq(financeiroIds), nomeMatch: cfg.financeiro.nomeMatch },
  };
}

export function cfgPadraoDeDepartamentos(deps: Pick<Departamento, 'id' | 'nome'>[]): AutocenterZonaConfig {
  const base: AutocenterZonaConfig = {
    vendas: { ids: [], nomeMatch: [...PADRAO_NOME_MATCH.vendas] },
    financeiro: { ids: [], nomeMatch: [...PADRAO_NOME_MATCH.financeiro] },
  };
  return expandirIdsPorNome(deps, base);
}

function mesclarMapa(padrao: ZonaDeptMap, override: Partial<ZonaDeptMap>): ZonaDeptMap {
  return {
    ids: uniq([...padrao.ids, ...(override.ids ?? [])]),
    nomeMatch: uniq([...padrao.nomeMatch, ...(override.nomeMatch ?? [])]),
  };
}

export function mesclarConfigZonas(
  padrao: AutocenterZonaConfig,
  file: { vendas?: Partial<ZonaDeptMap>; financeiro?: Partial<ZonaDeptMap> },
  deps: Pick<Departamento, 'id' | 'nome'>[],
): AutocenterZonaConfig {
  const mesclado: AutocenterZonaConfig = {
    vendas: mesclarMapa(padrao.vendas, file.vendas ?? {}),
    financeiro: mesclarMapa(padrao.financeiro, file.financeiro ?? {}),
  };
  return expandirIdsPorNome(deps, mesclado);
}

function arquivoConfig(dataDir = DATA_DIR): string {
  return dataDir === DATA_DIR ? safeDataPath('.escritorio-autocenter.json') : join(dataDir, '.escritorio-autocenter.json');
}

export async function lerConfigZonasAutocenter(dataDir = DATA_DIR): Promise<AutocenterZonaConfig> {
  const deps = await lerDepartamentos();
  const padrao = cfgPadraoDeDepartamentos(deps);
  try {
    const raw: unknown = JSON.parse(await readFile(arquivoConfig(dataDir), 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return padrao;
    const o = raw as Record<string, unknown>;
    return mesclarConfigZonas(
      padrao,
      {
        vendas: parseMapaParcial(o.vendas),
        financeiro: parseMapaParcial(o.financeiro),
      },
      deps,
    );
  } catch (e) {
    if (e instanceof Error && 'code' in e && (e as NodeJS.ErrnoException).code === 'ENOENT') return padrao;
    return padrao;
  }
}

function temResponsavel(responsavel: string | null | undefined): boolean {
  return typeof responsavel === 'string' && responsavel.trim().length > 0;
}

export function zonaDeAtribuicao(input: AtribuicaoZonaInput, cfg: AutocenterZonaConfig): ZonaAutocenter {
  if (input.statusConversa === 'resolvida') return 'saindo';
  if (!temResponsavel(input.responsavel)) return 'recepcao';
  const dept = input.departamento?.trim();
  if (dept && cfg.vendas.ids.includes(dept)) return 'vendas';
  if (dept && cfg.financeiro.ids.includes(dept)) return 'financeiro';
  return 'outros';
}