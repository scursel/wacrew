import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializarArquivo } from './atomic.js';
import {
  alertarDiscoSeCheio,
  aplicarRetencaoJsonl,
  aplicarRetencaoNoDataDir,
  limparTemporariosOrfaos,
  linhasPermitidas,
  podarMidiaPorIdade,
  podarSidecarJsonl,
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

describe('retenção concorrente e mídia', () => {
  it('não perde mensagens novas quando retenção e appends concorrem no mesmo groupDir', async () => {
    const groupDir = join(dir, 'grupo');
    await mkdir(groupDir, { recursive: true });
    const jsonl = join(groupDir, 'messages.jsonl');
    const corte = Date.parse('2026-12-01T00:00:00.000Z');
    await writeFile(
      jsonl,
      `${JSON.stringify({ id: 'velha', timestamp: '2026-11-01T00:00:00.000Z' })}\n`,
    );

    const TOTAL = 200;
    const agora = Date.now();
    const escritor = (async () => {
      for (let i = 0; i < TOTAL; i++) {
        await serializarArquivo(groupDir, async () => {
          const rec = { id: `nova-${i}`, timestamp: new Date(agora + i).toISOString() };
          await appendFile(jsonl, `${JSON.stringify(rec)}\n`, 'utf8');
        });
      }
    })();
    const retencao = aplicarRetencaoNoDataDir(dir, corte);
    await Promise.all([escritor, retencao]);

    const linhas = (await readFile(jsonl, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    expect(linhas.some((l) => l.id === 'velha')).toBe(false);
    expect(linhas).toHaveLength(TOTAL);
    expect(new Set(linhas.map((l) => l.id)).size).toBe(TOTAL);
  });

  it('remove mídia e transcripts antigos por idade e preserva recentes e sidecars', async () => {
    const groupDir = join(dir, 'grupo');
    const antigo = new Date(Date.now() - 10 * 86_400_000);
    const nomesAntigos: string[] = [];
    for (const kind of ['image', 'video', 'audio', 'document', 'sticker', 'gif']) {
      await mkdir(join(groupDir, kind), { recursive: true });
      const f = join(groupDir, kind, 'velho.bin');
      await writeFile(f, 'x');
      await utimes(f, antigo, antigo);
      nomesAntigos.push(f);
    }
    await mkdir(join(groupDir, 'transcripts'), { recursive: true });
    const txtAntigo = join(groupDir, 'transcripts', 'velho.txt');
    await writeFile(txtAntigo, 'x');
    await utimes(txtAntigo, antigo, antigo);
    nomesAntigos.push(txtAntigo);

    const recente = join(groupDir, 'image', 'novo.jpg');
    await writeFile(recente, 'x');
    const sidecarJson = join(groupDir, 'image', 'meta.json');
    const sidecarJsonl = join(groupDir, 'image', 'meta.jsonl');
    const avatar = join(groupDir, 'avatar.jpg');
    for (const f of [sidecarJson, sidecarJsonl]) {
      await writeFile(f, 'x');
      await utimes(f, antigo, antigo);
    }
    await writeFile(avatar, 'x');
    await utimes(avatar, antigo, antigo);

    const r = await podarMidiaPorIdade(groupDir, Date.now() - 5 * 86_400_000);
    expect(r.removidos).toBe(nomesAntigos.length);
    for (const f of nomesAntigos) await expect(stat(f)).rejects.toThrow();
    for (const f of [recente, sidecarJson, sidecarJsonl, avatar]) {
      await expect(stat(f)).resolves.toBeTruthy();
    }
  });
});

describe('retenção de sidecars e overlay de mídia', () => {
  it('compacta media.jsonl removendo overlays cuja mídia foi podada e preservando a existente', async () => {
    const groupDir = join(dir, 'grupo');
    const antigo = new Date(Date.now() - 10 * 86_400_000);
    await mkdir(join(groupDir, 'image'), { recursive: true });
    const apagada = join(groupDir, 'image', 'apagada.jpg');
    const preservada = join(groupDir, 'image', 'preservada.jpg');
    await writeFile(apagada, 'x');
    await utimes(apagada, antigo, antigo);
    await writeFile(preservada, 'x');
    const mediaJsonl = join(groupDir, 'media.jsonl');
    await writeFile(
      mediaJsonl,
      [
        JSON.stringify({ targetId: 'm1', mediaPath: 'grupo/image/apagada.jpg' }),
        JSON.stringify({ targetId: 'm2', mediaPath: 'grupo/image/preservada.jpg' }),
      ].join('\n') + '\n',
    );

    await podarMidiaPorIdade(groupDir, Date.now() - 5 * 86_400_000);

    const linhas = (await readFile(mediaJsonl, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { targetId: string; mediaPath: string });
    expect(linhas).toEqual([{ targetId: 'm2', mediaPath: 'grupo/image/preservada.jpg' }]);
  });

  it('compacta media.jsonl com last-wins por targetId', async () => {
    const groupDir = join(dir, 'grupo');
    await mkdir(join(groupDir, 'image'), { recursive: true });
    await writeFile(join(groupDir, 'image', 'f.jpg'), 'x');
    const mediaJsonl = join(groupDir, 'media.jsonl');
    await writeFile(
      mediaJsonl,
      [
        JSON.stringify({ targetId: 'm1', mediaPath: 'grupo/image/nao-existe.jpg' }),
        JSON.stringify({ targetId: 'm1', mediaPath: 'grupo/image/f.jpg' }),
      ].join('\n') + '\n',
    );
    await podarMidiaPorIdade(groupDir, Date.now() - 1000);
    const linhas = (await readFile(mediaJsonl, 'utf8')).trim().split('\n');
    expect(linhas).toHaveLength(1);
    expect(JSON.parse(linhas[0]!)).toEqual({ targetId: 'm1', mediaPath: 'grupo/image/f.jpg' });
  });

  it('não falha quando media.jsonl não existe', async () => {
    const groupDir = join(dir, 'grupo');
    await mkdir(groupDir, { recursive: true });
    const r = await podarMidiaPorIdade(groupDir, Date.now());
    expect(r.removidos).toBe(0);
  });

  it('poda linhas antigas de sidecar por timestamp e preserva recentes e sem timestamp', async () => {
    const path = join(dir, 'reactions.jsonl');
    const corte = Date.parse('2026-12-01T00:00:00.000Z');
    await writeFile(
      path,
      [
        JSON.stringify({ targetId: 'a', timestamp: '2026-11-01T00:00:00.000Z' }),
        JSON.stringify({ targetId: 'b', timestamp: '2026-12-10T00:00:00.000Z' }),
        JSON.stringify({ targetId: 'c' }),
        'corrompida',
      ].join('\n') + '\n',
    );
    const r = await podarSidecarJsonl(path, corte);
    expect(r.descartadas).toBe(1);
    const linhas = (await readFile(path, 'utf8')).trim().split('\n');
    expect(linhas).toHaveLength(3);
    expect(linhas.some((l) => l.includes('"targetId":"a"'))).toBe(false);
  });

  it('poda sidecars no data dir sob lock usando timestamps variados', async () => {
    const groupDir = join(dir, 'grupo');
    await mkdir(groupDir, { recursive: true });
    const corte = Date.parse('2026-12-01T00:00:00.000Z');
    const velhoIso = '2026-11-01T00:00:00.000Z';
    await writeFile(
      join(groupDir, 'messages.jsonl'),
      `${JSON.stringify({ id: 'nova', timestamp: '2026-12-10T00:00:00.000Z' })}\n`,
    );
    await writeFile(
      join(groupDir, 'calls.jsonl'),
      `${JSON.stringify({ callId: 'c1', timestamp: velhoIso })}\n`,
    );
    await writeFile(
      join(groupDir, 'polls.jsonl'),
      `${JSON.stringify({ id: 'p1', timestamp: velhoIso })}\n`,
    );
    await writeFile(
      join(groupDir, 'poll-votes.jsonl'),
      `${JSON.stringify({ pollId: 'p1', timestamp: velhoIso })}\n`,
    );
    await writeFile(
      join(groupDir, 'receipts.jsonl'),
      `${JSON.stringify({ targetId: 't1', timestamp: velhoIso })}\n`,
    );
    await writeFile(
      join(groupDir, 'edits.jsonl'),
      `${JSON.stringify({ targetId: 't1', timestamp: velhoIso })}\n`,
    );
    await writeFile(
      join(groupDir, 'deletes.jsonl'),
      `${JSON.stringify({ targetId: 't1', timestamp: velhoIso })}\n`,
    );

    await aplicarRetencaoNoDataDir(dir, corte);

    for (const nome of [
      'calls.jsonl',
      'polls.jsonl',
      'poll-votes.jsonl',
      'receipts.jsonl',
      'edits.jsonl',
      'deletes.jsonl',
    ]) {
      expect((await readFile(join(groupDir, nome), 'utf8')).trim()).toBe('');
    }
  });
});
