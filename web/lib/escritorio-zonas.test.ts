import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutocenterZonaConfig } from './escritorio-zonas';
import { cfgPadraoDeDepartamentos, zonaDeAtribuicao } from './escritorio-zonas';

const depsFixture = [
  { id: 'vendas', nome: 'Vendas', descricao: '', membros: [] },
  { id: 'financeiro', nome: 'Financeiro', descricao: '', membros: [] },
  { id: 'suporte', nome: 'Suporte', descricao: '', membros: [] },
  { id: 'vendas-sp', nome: 'Vendas SP', descricao: '', membros: [] },
];

function cfgFromDeps() {
  return cfgPadraoDeDepartamentos(depsFixture);
}

describe('zonaDeAtribuicao', () => {
  let cfg: AutocenterZonaConfig;

  beforeEach(() => {
    cfg = cfgFromDeps();
  });

  it('resolvida → saindo (mesmo sem responsável)', () => {
    expect(
      zonaDeAtribuicao(
        { responsavel: null, departamento: 'vendas', statusConversa: 'resolvida' },
        cfg,
      ),
    ).toBe('saindo');
  });

  it('sem responsável → recepção (mesmo com departamento sugerido)', () => {
    expect(
      zonaDeAtribuicao(
        { responsavel: null, departamento: 'financeiro', statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('recepcao');
    expect(
      zonaDeAtribuicao(
        { responsavel: '', departamento: 'vendas', statusConversa: 'esperando' },
        cfg,
      ),
    ).toBe('recepcao');
  });

  it('com responsável e dept Vendas → vendas', () => {
    expect(
      zonaDeAtribuicao(
        { responsavel: 'ana', departamento: 'vendas', statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('vendas');
  });

  it('com responsável e dept Financeiro → financeiro', () => {
    expect(
      zonaDeAtribuicao(
        { responsavel: 'bob', departamento: 'financeiro', statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('financeiro');
  });

  it('com responsável noutro dept → outros', () => {
    expect(
      zonaDeAtribuicao(
        { responsavel: 'carlos', departamento: 'suporte', statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('outros');
    expect(
      zonaDeAtribuicao(
        { responsavel: 'diana', departamento: null, statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('outros');
  });
});

describe('cfgPadraoDeDepartamentos', () => {
  it('mapeia nomes com venda/finance por padrão', () => {
    const cfg = cfgPadraoDeDepartamentos(depsFixture);
    expect(cfg.vendas.ids).toEqual(expect.arrayContaining(['vendas', 'vendas-sp']));
    expect(cfg.financeiro.ids).toContain('financeiro');
    expect(cfg.vendas.nomeMatch.map((s) => s.toLowerCase())).toContain('venda');
    expect(cfg.financeiro.nomeMatch.map((s) => s.toLowerCase())).toContain('finance');
  });

  it('mapeia Peças para vendas sem falso positivo em Pós-Venda', () => {
    const cfg = cfgPadraoDeDepartamentos([
      { id: 'pecas', nome: 'Peças' },
      { id: 'pos-venda', nome: 'Pós-Venda' },
    ]);
    expect(cfg.vendas.ids).toContain('pecas');
    expect(cfg.vendas.ids).not.toContain('pos-venda');
  });
});

describe('lerConfigZonasAutocenter', () => {
  let tmp = '';
  let lerConfigZonasAutocenter: typeof import('./escritorio-zonas').lerConfigZonasAutocenter;

  afterEach(async () => {
    if (tmp) await rm(tmp, { recursive: true, force: true });
    tmp = '';
    delete process.env.WAC_DATA_DIR;
    vi.resetModules();
  });

  beforeEach(async () => {
    tmp = await mkdtemp(join(tmpdir(), 'wac-zonas-'));
    process.env.WAC_DATA_DIR = tmp;
    await mkdir(join(tmp, '.equipe'), { recursive: true });
    await writeFile(
      join(tmp, '.equipe', 'departamentos.json'),
      JSON.stringify(depsFixture),
      'utf8',
    );
    vi.resetModules();
    ({ lerConfigZonasAutocenter } = await import('./escritorio-zonas'));
  });

  it('sem arquivo usa defaults dos departamentos', async () => {
    const cfg = await lerConfigZonasAutocenter(tmp);
    expect(cfg.vendas.ids).toContain('vendas');
    expect(cfg.financeiro.ids).toContain('financeiro');
  });

  it('override de ids no arquivo', async () => {
    await writeFile(
      join(tmp, '.escritorio-autocenter.json'),
      JSON.stringify({
        vendas: { ids: ['custom-vendas'] },
        financeiro: { ids: ['custom-fin'] },
      }),
      'utf8',
    );
    const cfg = await lerConfigZonasAutocenter(tmp);
    expect(cfg.vendas.ids).toContain('custom-vendas');
    expect(cfg.vendas.ids).toContain('vendas');
    expect(cfg.financeiro.ids).toContain('custom-fin');
  });

  it('nomeMatch Vendas SP no arquivo inclui dept vendas-sp', async () => {
    await writeFile(
      join(tmp, '.escritorio-autocenter.json'),
      JSON.stringify({
        vendas: { nomeMatch: ['Vendas SP'] },
      }),
      'utf8',
    );
    const cfg = await lerConfigZonasAutocenter(tmp);
    expect(cfg.vendas.ids).toContain('vendas-sp');
    expect(
      zonaDeAtribuicao(
        { responsavel: 'x', departamento: 'vendas-sp', statusConversa: 'aberta' },
        cfg,
      ),
    ).toBe('vendas');
  });

  it('arquivo inválido cai no padrão', async () => {
    await writeFile(join(tmp, '.escritorio-autocenter.json'), '{ broken', 'utf8');
    const cfg = await lerConfigZonasAutocenter(tmp);
    expect(cfg.vendas.ids).toContain('vendas');
  });
});