import { spawn } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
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

describe('lock de arquivo entre instâncias e retomada', () => {
  let dir: string;
  const original = process.env.WAC_LOCK_TTL_MS;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'atomic-lock-'));
  });
  afterEach(async () => {
    if (original === undefined) delete process.env.WAC_LOCK_TTL_MS;
    else process.env.WAC_LOCK_TTL_MS = original;
    await rm(dir, { recursive: true, force: true });
  });

  it('retoma lock obsoleto de pid morto', async () => {
    const path = join(dir, 'morto.json');
    const lock = join(dir, '.wac-locks', `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
    await import('node:fs/promises').then((fs) =>
      fs.mkdir(join(dir, '.wac-locks'), { recursive: true }),
    );
    await writeFile(lock, JSON.stringify({ pid: 999999, token: '999999 antigo', at: Date.now() }));
    const resultado = await serializarArquivo(path, async () => 'ok');
    expect(resultado).toBe('ok');
  });

  it('pid do próprio processo não é tratado como morto: TTL curto ainda segura lock ativo', async () => {
    process.env.WAC_LOCK_TTL_MS = '80';
    const path = join(dir, 'ativo.json');
    const ordem: string[] = [];
    const primeira = serializarArquivo(path, async () => {
      ordem.push('inicio-1');
      await new Promise((r) => setTimeout(r, 200));
      ordem.push('fim-1');
    });
    const segunda = serializarArquivo(path, async () => {
      ordem.push('inicio-2');
      ordem.push('fim-2');
    });
    await Promise.all([primeira, segunda]);
    expect(ordem).toEqual(['inicio-1', 'fim-1', 'inicio-2', 'fim-2']);
  });

  it('heartbeat renova o lock em operações mais longas que o TTL', async () => {
    process.env.WAC_LOCK_TTL_MS = '120';
    const path = join(dir, 'longo.json');
    const raiz = fileURLToPath(new URL('../..', import.meta.url));
    const tsx = join(raiz, 'node_modules/.bin/tsx');
    const atomicUrl = pathToFileURL(join(raiz, 'src/storage/atomic.ts')).href;
    const script = join(dir, 'contende.mts');
    await writeFile(
      script,
      `import { serializarArquivo } from ${JSON.stringify(atomicUrl)};
await serializarArquivo(${JSON.stringify(path)}, async () => {
  process.stdout.write('entrou\\n');
});
`,
    );
    const eventos: string[] = [];
    const segurou = serializarArquivo(path, async () => {
      eventos.push('dono-inicio');
      await new Promise((r) => setTimeout(r, 360));
      eventos.push('dono-fim');
    });
    await new Promise((r) => setTimeout(r, 30));
    const filho = spawn(tsx, [script], { stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    let erro = '';
    filho.stdout.on('data', (d) => {
      saida += String(d);
      eventos.push(`filho-${String(d).trim()}`);
    });
    filho.stderr.on('data', (d) => (erro += String(d)));
    const done = new Promise<void>((resolve, reject) => {
      filho.on('error', reject);
      filho.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`filho ${code}: ${erro}`));
      });
    });
    await Promise.all([segurou, done]);
    expect(eventos).toEqual(['dono-inicio', 'dono-fim', 'filho-entrou']);
    expect(saida).toContain('entrou');
  });

  it('não remove nem rouba lock fresco de outro processo vivo', async () => {
    process.env.WAC_LOCK_TTL_MS = '150';
    const path = join(dir, 'novo.json');
    const lockDir = join(dir, '.wac-locks');
    const lock = join(lockDir, `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
    const fs = await import('node:fs/promises');
    await fs.mkdir(lockDir, { recursive: true });
    const dono = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 5000)'], { stdio: 'ignore' });
    try {
      const payload = JSON.stringify({
        pid: dono.pid,
        token: `${dono.pid} vigente`,
        at: Date.now(),
      });
      await writeFile(lock, payload);
      const corrida = serializarArquivo(path, async () => 'ok');
      await new Promise((r) => setTimeout(r, 60));
      // Antes do TTL, o lock do processo vivo continua intacto (não é roubado).
      expect(await readFile(lock, 'utf8')).toBe(payload);
      expect(await corrida).toBe('ok');
    } finally {
      dono.kill('SIGKILL');
    }
  });
});
