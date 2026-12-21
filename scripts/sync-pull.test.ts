import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const TSX = join(RAIZ, 'node_modules/.bin/tsx');
const SYNC = join(RAIZ, 'scripts/sync-pull.ts');

describe('sync-pull incremental concorrente com o coletor (item 42)', () => {
  let dir: string;
  let server: ReturnType<typeof createServer>;
  let url: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-sync-'));
    const remoto = [
      JSON.stringify({ id: 'A', timestamp: '2026-12-21T10:00:00.000Z' }),
      JSON.stringify({ id: 'B', timestamp: '2026-12-21T10:01:00.000Z' }),
    ].join('\n') + '\n';
    server = createServer((req, res) => {
      if (req.url === '/api/sync/manifest') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ files: [{ path: 'grupo/messages.jsonl', mtime: 2 }] }));
      } else if (req.url === '/api/sync/file/grupo/messages.jsonl') {
        // Atraso dá janela pro coletor anexar durante o sync.
        setTimeout(() => res.end(remoto), 150);
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    url = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;
  });

  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  });

  it('anexa só o que falta sem apagar linha do coletor e sem reescrever o arquivo', async () => {
    const arquivo = join(dir, 'grupo', 'messages.jsonl');
    await mkdir(join(dir, 'grupo'), { recursive: true });
    await writeFile(arquivo, `${JSON.stringify({ id: 'A', timestamp: '2026-12-21T10:00:00.000Z' })}\n`);
    const { stat } = await import('node:fs/promises');
    const inoAntes = (await stat(arquivo)).ino;

    const filho = spawn(TSX, [SYNC], {
      env: {
        ...process.env,
        WAC_DATA_DIR: dir,
        WAC_CLOUD_URL: url,
        WAC_CLOUD_USER: 'u',
        WAC_CLOUD_PASS: 'p',
        WAC_SYNC_SCOPE: 'all',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let saida = '';
    filho.stdout.on('data', (d) => (saida += String(d)));
    filho.stderr.on('data', (d) => (saida += String(d)));
    // Coletor anexa enquanto o sync está baixando/mergeando.
    await new Promise((r) => setTimeout(r, 30));
    await appendFile(arquivo, `${JSON.stringify({ id: 'C', timestamp: '2026-12-21T10:02:00.000Z' })}\n`);
    const code = await new Promise<number | null>((resolve, reject) => {
      filho.on('error', reject);
      filho.on('close', resolve);
    });
    expect(code, saida).toBe(0);

    const linhas = (await readFile(arquivo, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: string });
    expect(linhas.map((l) => l.id).sort()).toEqual(['A', 'B', 'C']);
    expect(new Set(linhas.map((l) => l.id)).size).toBe(3);
    expect((await stat(arquivo)).ino).toBe(inoAntes);
  });
});
