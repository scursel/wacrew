import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { compactarReceipts } from './fileStore';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wac-receipts-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('compactarReceipts', () => {
  it('mantém só a última linha de cada mensagem, na ordem da última aparição', async () => {
    const path = join(dir, 'receipts.jsonl');
    const l = (id: string, n: number) =>
      JSON.stringify({ targetId: id, status: 'read', readBy: n, deliveredBy: n, timestamp: 't' });
    await writeFile(
      path,
      [l('a', 1), l('b', 1), l('a', 2), 'lixo', '', l('b', 3), l('c', 1)].join('\n'),
    );
    const r = await compactarReceipts(path);
    const linhas = (await readFile(path, 'utf8'))
      .trim()
      .split('\n')
      .map((x) => JSON.parse(x));
    expect(linhas.map((x) => [x.targetId, x.readBy])).toEqual([
      ['a', 2],
      ['b', 3],
      ['c', 1],
    ]);
    expect(r.depois).toBeLessThan(r.antes);
  });
});
