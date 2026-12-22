import { spawn } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportarContatosCsv } from './contatos-crm';
import { alterarJsonAtomico, serializarPorArquivo, writeJsonAtomic } from './json-store';

describe('writeJsonAtomic', () => {
  it('grava com o modo pedido (o temporário já nasce restrito)', async () => {
    const arq = join(await mkdtemp(join(tmpdir(), 'wac-json-')), 'segredo.json');
    await writeJsonAtomic(arq, { a: 1 }, { mode: 0o600 });
    expect((await stat(arq)).mode & 0o777).toBe(0o600);
  });
});

describe('alterarJsonAtomico', () => {
  it('serializa atualizações concorrentes sem perder nenhuma escrita', async () => {
    const arq = join(await mkdtemp(join(tmpdir(), 'wac-json-')), 'cont.json');
    await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        alterarJsonAtomico<number[]>(arq, [], (arr) => {
          arr.push(i);
        }),
      ),
    );
    const final = JSON.parse(await readFile(arq, 'utf8')) as number[];
    expect(final).toHaveLength(15);
    expect(new Set(final).size).toBe(15);
  });

  it('falha fechado quando o JSON existente está corrompido sem zerar o arquivo', async () => {
    const arq = join(await mkdtemp(join(tmpdir(), 'wac-json-')), 'corrupto.json');
    await writeFile(arq, '{corrompido', 'utf8');
    await expect(alterarJsonAtomico<string[]>(arq, [], (arr) => [...arr, 'novo'])).rejects.toThrow();
    expect(await readFile(arq, 'utf8')).toBe('{corrompido');
  });
});

describe('CSV formula injection', () => {
  it('neutraliza células começando com =, +, -, @', () => {
    const csv = exportarContatosCsv([
      { id: '1', nome: '=CMD()', telefone: '+5511999', empresa: '@evil', notas: '-1+1', atualizadoEm: '' },
    ]);
    expect(csv).toContain("'=CMD()");
    expect(csv).toContain("'+5511999");
    expect(csv).toContain("'@evil");
    expect(csv).toContain("'-1+1");
  });
});

describe('lock de arquivo do painel', () => {
  it('retoma lock obsoleto de pid morto e PID reutilizado do próprio pid', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-json-lock-'));
    const path = join(dir, 'dados.json');
    const lockDir = join(dir, '.wac-locks');
    const lock = join(lockDir, `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
    await import('node:fs/promises').then((fs) => fs.mkdir(lockDir, { recursive: true }));
    await writeFile(lock, JSON.stringify({ pid: 999999, token: '999999 morto', at: Date.now() }));
    expect(await serializarPorArquivo(path, async () => 'ok')).toBe('ok');

    const anterior = process.env.WAC_LOCK_TTL_MS;
    process.env.WAC_LOCK_TTL_MS = '30000';
    try {
      await writeFile(
        lock,
        JSON.stringify({
          pid: process.pid,
          inicio: 'outro-inicio',
          token: 'reusado',
          at: Date.now(),
        }),
      );
      const inicio = Date.now();
      expect(await serializarPorArquivo(path, async () => 'ok2')).toBe('ok2');
      expect(Date.now() - inicio).toBeLessThan(1500);
    } finally {
      if (anterior === undefined) delete process.env.WAC_LOCK_TTL_MS;
      else process.env.WAC_LOCK_TTL_MS = anterior;
    }
  });

  it('exclusão mútua entre dois processos reais com TTL curto', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-json-mutex-'));
    const path = join(dir, 'mutex.json');
    const log = join(dir, 'mutex.log');
    const raiz = join(__dirname, '..', '..');
    const tsx = join(raiz, 'node_modules/.bin/tsx');
    const storeUrl = pathToFileURL(join(raiz, 'web/lib/json-store.ts')).href;
    const script = join(dir, 'mutex.mts');
    await writeFile(
      script,
      `import { appendFile } from 'node:fs/promises';
import { serializarPorArquivo } from ${JSON.stringify(storeUrl)};
const [path, log, id] = process.argv.slice(2);
await serializarPorArquivo(path, async () => {
  await appendFile(log, 'in-' + id + '\\n');
  await new Promise((r) => setTimeout(r, 150));
  await appendFile(log, 'out-' + id + '\\n');
});
`,
    );
    const rodar = (id: string) =>
      new Promise<void>((resolve, reject) => {
        const filho = spawn(tsx, [script, path, log, id], { stdio: ['ignore', 'pipe', 'pipe'] });
        let erro = '';
        filho.stderr.on('data', (d) => (erro += String(d)));
        filho.on('error', reject);
        filho.on('close', (code) =>
          code === 0 ? resolve() : reject(new Error(`filho ${id} ${code}: ${erro}`)),
        );
      });
    const anterior = process.env.WAC_LOCK_TTL_MS;
    process.env.WAC_LOCK_TTL_MS = '200';
    try {
      await Promise.all([rodar('a'), rodar('b')]);
    } finally {
      if (anterior === undefined) delete process.env.WAC_LOCK_TTL_MS;
      else process.env.WAC_LOCK_TTL_MS = anterior;
    }
    const linhas = (await readFile(log, 'utf8')).trim().split('\n');
    expect(linhas).toHaveLength(4);
    expect(linhas[0].replace('in-', '')).toBe(linhas[1].replace('out-', ''));
    expect(linhas[2].replace('in-', '')).toBe(linhas[3].replace('out-', ''));
  });
});
