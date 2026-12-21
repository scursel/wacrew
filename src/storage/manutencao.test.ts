import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  alertarDiscoSeCheio,
  aplicarRetencaoJsonl,
  limparTemporariosOrfaos,
  linhasPermitidas,
  verificarDisco,
} from './manutencao.js';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wac-manutencao-'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

describe('limparTemporariosOrfaos', () => {
  it('remove .tmp/.part antigos (inclusive aninhados) e preserva recentes e finais', async () => {
    const agora = Date.now();
    await mkdir(join(dir, 'g1', 'image'), { recursive: true });
    const antigo = join(dir, 'g1', 'image', 'a.jpg.part');
    const tmpAntigo = join(dir, '.123.abc.tmp');
    const recente = join(dir, 'g1', '.999.recente.tmp');
    const final = join(dir, 'g1', 'messages.jsonl');
    await writeFile(antigo, 'aa');
    await writeFile(tmpAntigo, 'bbb');
    await writeFile(recente, 'c');
    await writeFile(final, '[]');

    const velho = new Date(agora - 2 * 60 * 60 * 1000);
    await utimes(antigo, velho, velho);
    await utimes(tmpAntigo, velho, velho);

    const r = await limparTemporariosOrfaos(dir, { ttlMs: 60 * 60 * 1000, now: agora });
    expect(r.removidos.sort()).toEqual([tmpAntigo, antigo].sort());
    expect(r.bytes).toBe(5);
    await expect(readFile(antigo)).rejects.toThrow();
    await expect(readFile(tmpAntigo)).rejects.toThrow();
    expect(await readFile(recente, 'utf8')).toBe('c');
    expect(await readFile(final, 'utf8')).toBe('[]');
  });
});

describe('linhasPermitidas', () => {
  it('descarta só linhas com timestamp anterior ao corte e preserva as demais', () => {
    const corte = Date.parse('2026-12-01T00:00:00.000Z');
    const linhas = [
      JSON.stringify({ id: 'a', timestamp: '2026-11-30T23:59:59.000Z' }),
      JSON.stringify({ id: 'b', timestamp: '2026-12-01T00:00:00.000Z' }),
      JSON.stringify({ id: 'c', ts: Date.parse('2026-12-02T00:00:00.000Z') }),
      JSON.stringify({ id: 'd' }),
      'linha corrompida',
    ];
    const r = linhasPermitidas(linhas, corte);
    expect(r.descartadas).toBe(1);
    expect(r.permitidas).toEqual([linhas[1], linhas[2], linhas[3], linhas[4]]);
  });

  it('aplica retenção atômica ao jsonl e mantém o arquivo intacto sem descartes', async () => {
    const path = join(dir, 'messages.jsonl');
    const corte = Date.parse('2026-12-01T00:00:00.000Z');
    await writeFile(
      path,
      `${JSON.stringify({ id: 'velho', timestamp: '2026-11-01T00:00:00.000Z' })}\n${JSON.stringify({ id: 'novo', timestamp: '2026-12-10T00:00:00.000Z' })}\n`,
    );
    const r = await aplicarRetencaoJsonl(path, corte);
    expect(r.descartadas).toBe(1);
    const linhas = (await readFile(path, 'utf8')).trim().split('\n');
    expect(linhas).toHaveLength(1);
    expect(JSON.parse(linhas[0]!).id).toBe('novo');

    const r2 = await aplicarRetencaoJsonl(path, corte);
    expect(r2.descartadas).toBe(0);
  });
});

describe('verificarDisco / alertarDiscoSeCheio', () => {
  it('calcula percentual e alerta acima do limite usando statfs injetado', async () => {
    const statfsFn = async () => ({ bavail: 50, blocks: 100, bsize: 4096 });
    const s = await verificarDisco('/qualquer', { limitePct: 40, statfsFn });
    expect(s.pct).toBe(50);
    expect(s.alerta).toBe(true);

    const warn = vi.fn();
    await alertarDiscoSeCheio('/qualquer', { warn }, { limitePct: 40, statfsFn });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![1]).toContain('limite');
  });

  it('não alerta abaixo do limite', async () => {
    const statfsFn = async () => ({ bavail: 90, blocks: 100, bsize: 4096 });
    const warn = vi.fn();
    await alertarDiscoSeCheio('/qualquer', { warn }, { limitePct: 90, statfsFn });
    expect(warn).not.toHaveBeenCalled();
  });
});
