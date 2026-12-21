import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { adquirirLockInstancia, arquivoLockInstancia } from './lock-instancia';

const RAIZ = fileURLToPath(new URL('../..', import.meta.url));
const TSX = join(RAIZ, 'node_modules/.bin/tsx');
const MOD = pathToFileURL(join(RAIZ, 'src/storage/lock-instancia.ts')).href;

describe('lock de instância do coletor (item 42)', () => {
  let dir: string;
  const filhos: Array<{ kill: () => void }> = [];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-lock-inst-'));
  });

  afterEach(async () => {
    for (const f of filhos.splice(0)) f.kill();
    await rm(dir, { recursive: true, force: true });
  });

  it('segundo processo coletor é barrado enquanto o primeiro está vivo', async () => {
    const lock = arquivoLockInstancia(dir);
    const pronto = join(dir, 'pronto');
    const script = join(dir, 'solta.mts');
    await writeFile(
      script,
      `import { writeFile, readFile } from 'node:fs/promises';
import { adquirirLockInstancia } from ${JSON.stringify(MOD)};
const liberar = adquirirLockInstancia(${JSON.stringify(lock)});
await writeFile(${JSON.stringify(pronto)}, '1');
for (;;) { try { await readFile(${JSON.stringify(pronto + '-fim')}, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
liberar();
`,
    );
    const filho = spawn(TSX, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let erro = '';
    filho.stderr.on('data', (d) => (erro += String(d)));
    filhos.push({ kill: () => filho.kill('SIGKILL') });
    const fim = Date.now() + 10_000;
    for (;;) {
      try {
        await readFile(pronto, 'utf8');
        break;
      } catch {
        if (Date.now() > fim) throw new Error(`timeout\n${erro}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    }

    expect(() => adquirirLockInstancia(lock)).toThrow(/já existe um coletor/);

    await writeFile(`${pronto}-fim`, '1');
    await new Promise<void>((resolve, reject) => {
      filho.on('close', (code) =>
        code === 0 ? resolve() : reject(new Error(`saiu ${code}: ${erro}`)),
      );
    });
    const liberar2 = adquirirLockInstancia(lock);
    liberar2();
  });

  it('lock de dono morto (pid inexistente) é reciclado', async () => {
    const lock = arquivoLockInstancia(dir);
    await writeFile(lock, '999999 12345\n');
    const liberar = adquirirLockInstancia(lock);
    const conteudo = await readFile(lock, 'utf8');
    expect(conteudo.trim().split(/\s+/)[0]).toBe(String(process.pid));
    liberar();
    await expect(stat(lock)).rejects.toThrow();
  });

  it('não usa o arquivo do lock do supervisor', () => {
    expect(arquivoLockInstancia(dir)).toBe(join(dir, '.collector.lock'));
    expect(arquivoLockInstancia(dir)).not.toBe(join(dir, '.supervisor.lock'));
  });
});
