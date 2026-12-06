import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { serializarArquivo, writeJsonAtomicNode } from './atomic.js';

describe('writeJsonAtomicNode', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'atomic-test-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  it('serializa operações no mesmo arquivo e continua após erro', async () => {
    const path = join(dir, 'fila.json');
    const ordem: number[] = [];
    let liberar!: () => void;
    const espera = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const primeira = serializarArquivo(path, async () => {
      await espera;
      ordem.push(1);
      throw new Error('falha');
    });
    const segunda = serializarArquivo(path, async () => {
      ordem.push(2);
    });
    await Promise.resolve();
    expect(ordem).toEqual([]);
    liberar();
    await expect(primeira).rejects.toThrow('falha');
    await segunda;
    expect(ordem).toEqual([1, 2]);
  });

  it('grava o JSON com quebra de linha final', async () => {
    const path = join(dir, 'um.json');
    await writeJsonAtomicNode(path, { ok: true });
    expect(await readFile(path, 'utf8')).toBe('{\n  "ok": true\n}\n');
  });

  it('cria o diretório pai quando não existe', async () => {
    const path = join(dir, 'a', 'b', 'estado.json');
    await writeJsonAtomicNode(path, [1, 2, 3]);
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual([1, 2, 3]);
  });

  it('escritas paralelas no mesmo diretório dão certo e não deixam .tmp', async () => {
    // Relógio congelado: força o pior caso, todas as escritas no mesmo milissegundo.
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);
    const total = 50;
    const arquivos = Array.from({ length: total }, (_, i) => ({
      path: join(dir, `arquivo-${i}.json`),
      data: { indice: i, texto: `conteudo-${i}` },
    }));

    await Promise.all(arquivos.map((a) => writeJsonAtomicNode(a.path, a.data)));

    for (const a of arquivos) {
      expect(JSON.parse(await readFile(a.path, 'utf8'))).toEqual(a.data);
    }
    const nomes = await readdir(dir);
    expect(nomes.filter((n) => n.endsWith('.tmp'))).toEqual([]);
    expect(nomes).toHaveLength(total);
  });
});
