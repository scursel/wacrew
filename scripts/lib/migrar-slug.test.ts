import { describe, expect, it } from 'vitest';
import { parseArgs, pathInside, rewriteMediaPrefix, slugProblem } from './migrar-slug';

describe('rewriteMediaPrefix', () => {
  it('troca o prefixo do mediaPath das linhas do slug duplicado', () => {
    const jsonl =
      JSON.stringify({ id: '1', mediaPath: 'grupo-novo/image/a.jpg' }) +
      '\n' +
      JSON.stringify({ id: '2', mediaPath: null }) +
      '\n' +
      JSON.stringify({ id: '3', text: 'sem mídia' }) +
      '\n';
    const out = rewriteMediaPrefix(jsonl, 'grupo-novo', 'grupo-canonico');
    const linhas = out.trim().split('\n').map((l) => JSON.parse(l));
    expect(linhas[0].mediaPath).toBe('grupo-canonico/image/a.jpg');
    expect(linhas[1].mediaPath).toBeNull();
    expect(linhas[2].text).toBe('sem mídia');
  });

  it('não toca em mediaPath de outro slug nem em linha inválida', () => {
    const jsonl = JSON.stringify({ id: '1', mediaPath: 'outro-grupo/image/a.jpg' }) + '\nlinha-invalida\n';
    const out = rewriteMediaPrefix(jsonl, 'grupo-novo', 'grupo-canonico');
    expect(out).toContain('outro-grupo/image/a.jpg');
    expect(out).toContain('linha-invalida');
  });
});

describe('slugProblem', () => {
  it('aceita um slug que o slugify produz', () => {
    expect(slugProblem('grupo-novo')).toBeNull();
    expect(slugProblem('sem-nome')).toBeNull();
  });

  it('recusa o que sai do diretório de dados', () => {
    expect(slugProblem('..')).toMatch(/slug inválido/);
    expect(slugProblem('../fora')).toMatch(/slug inválido/);
    expect(slugProblem('a/b')).toMatch(/slug inválido/);
    expect(slugProblem('a\\b')).toMatch(/slug inválido/);
  });

  it('recusa o que o slugify nunca produz', () => {
    expect(slugProblem('-hifen')).toMatch(/slug inválido/);
    expect(slugProblem('Grupo Novo')).toMatch(/slug inválido/);
    expect(slugProblem('')).toMatch(/slug inválido/);
    expect(slugProblem('a'.repeat(81))).toMatch(/slug inválido/);
  });

  it('mostra o slug que o slugify daria, para o usuário corrigir', () => {
    expect(slugProblem('Grupo Novo')).toContain('grupo-novo');
  });
});

describe('pathInside', () => {
  it('resolve um slug válido dentro do diretório de dados', () => {
    expect(pathInside('/srv/dados', 'grupo-novo')).toBe('/srv/dados/grupo-novo');
  });

  it('recusa um caminho que escapa do diretório de dados', () => {
    expect(pathInside('/srv/dados', '..')).toBeNull();
    expect(pathInside('/srv/dados', '../fora')).toBeNull();
    expect(pathInside('/srv/dados', '/etc')).toBeNull();
    // um diretório vizinho com o mesmo prefixo não conta como dentro
    expect(pathInside('/srv/dados', '../dados-2')).toBeNull();
  });
});

describe('parseArgs', () => {
  it('pede ajuda com -h e --help', () => {
    expect(parseArgs(['-h'])).toEqual({ kind: 'help' });
    expect(parseArgs(['--help'])).toEqual({ kind: 'help' });
    expect(parseArgs(['grupo-novo', 'grupo-velho', '--help'])).toEqual({ kind: 'help' });
  });

  it('lê os dois slugs e o --dry-run', () => {
    expect(parseArgs(['grupo-novo', 'grupo-velho'])).toEqual({
      kind: 'run',
      canon: 'grupo-novo',
      dup: 'grupo-velho',
      dryRun: false,
    });
    expect(parseArgs(['grupo-novo', 'grupo-velho', '--dry-run'])).toEqual({
      kind: 'run',
      canon: 'grupo-novo',
      dup: 'grupo-velho',
      dryRun: true,
    });
  });

  it('recusa contagem errada de argumentos e slug inválido', () => {
    expect(parseArgs([]).kind).toBe('error');
    expect(parseArgs(['grupo-novo']).kind).toBe('error');
    expect(parseArgs(['grupo-novo', 'grupo-velho', 'extra']).kind).toBe('error');
    expect(parseArgs(['../fora', 'grupo-velho'])).toEqual({
      kind: 'error',
      message: expect.stringContaining('slug inválido'),
    });
    expect(parseArgs(['grupo-novo', 'grupo-novo']).kind).toBe('error');
    expect(parseArgs(['grupo-novo', 'grupo-velho', '--turbo']).kind).toBe('error');
  });
});
