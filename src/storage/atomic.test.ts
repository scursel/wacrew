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

  it('mesmo pid com início diferente (PID reutilizado) é retomado sem esperar o TTL', async () => {
    process.env.WAC_LOCK_TTL_MS = '30000';
    const path = join(dir, 'reusado.json');
    const lockDir = join(dir, '.wac-locks');
    const lock = join(lockDir, `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
    const fs = await import('node:fs/promises');
    await fs.mkdir(lockDir, { recursive: true });
    await writeFile(
      lock,
      JSON.stringify({
        pid: process.pid,
        inicio: 'inicio-antigo-diferente',
        token: 'x',
        at: Date.now(),
      }),
    );
    const inicio = Date.now();
    expect(await serializarArquivo(path, async () => 'ok')).toBe('ok');
    expect(Date.now() - inicio).toBeLessThan(1500);
  });

  it('exclusão mútua e heartbeat entre dois processos reais (TTL curto)', async () => {
    process.env.WAC_LOCK_TTL_MS = '150';
    const path = join(dir, 'longo.json');
    const raiz = fileURLToPath(new URL('../..', import.meta.url));
    const tsx = join(raiz, 'node_modules/.bin/tsx');
    const atomicUrl = pathToFileURL(join(raiz, 'src/storage/atomic.ts')).href;
    const script = join(dir, 'contende.mts');
    await writeFile(
      script,
      `import { writeFile, appendFile } from 'node:fs/promises';
import { serializarArquivo } from ${JSON.stringify(atomicUrl)};
const [path, log, pronto, solta] = process.argv.slice(2);
await writeFile(pronto, '1');
for (;;) { try { await (await import('node:fs/promises')).readFile(solta, 'utf8'); break; } catch { await new Promise((r) => setTimeout(r, 5)); } }
await serializarArquivo(path, async () => {
  await appendFile(log, 'filho-entrou\\n');
});
`,
    );
    const ready = join(dir, 'pronto-filho');
    const solta = join(dir, 'solta');
    const log = join(dir, 'eventos.log');
    const eventos: string[] = [];
    // O pai segura o lock por ~2x o TTL (heartbeat precisa renovar), só depois solta o filho.
    const segurou = serializarArquivo(path, async () => {
      eventos.push('dono-inicio');
      await writeFile(solta, '1');
      await new Promise((r) => setTimeout(r, 400));
      eventos.push('dono-fim');
    });
    const filho = spawn(tsx, [script, path, log, ready, solta], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let erro = '';
    filho.stderr.on('data', (d) => (erro += String(d)));
    const done = new Promise<void>((resolve, reject) => {
      filho.on('error', reject);
      filho.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`filho ${code}: ${erro}`));
      });
    });
    await segurou;
    await done;
    expect(eventos).toEqual(['dono-inicio', 'dono-fim']);
    expect(await readFile(log, 'utf8')).toBe('filho-entrou\n');
  });

  it('dois processos concorrentes não entram ao mesmo tempo no lock', async () => {
    process.env.WAC_LOCK_TTL_MS = '200';
    const path = join(dir, 'mutex.json');
    const raiz = fileURLToPath(new URL('../..', import.meta.url));
    const tsx = join(raiz, 'node_modules/.bin/tsx');
    const atomicUrl = pathToFileURL(join(raiz, 'src/storage/atomic.ts')).href;
    const log = join(dir, 'mutex.log');
    const script = join(dir, 'mutex.mts');
    await writeFile(
      script,
      `import { appendFile } from 'node:fs/promises';
import { serializarArquivo } from ${JSON.stringify(atomicUrl)};
const [path, log, id] = process.argv.slice(2);
await serializarArquivo(path, async () => {
  await appendFile(log, 'in-' + id + '\\n');
  await new Promise((r) => setTimeout(r, 120));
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
    await Promise.all([rodar('a'), rodar('b')]);
    const linhas = (await readFile(log, 'utf8')).trim().split('\n');
    expect(linhas).toHaveLength(4);
    // Sem sobreposição: cada 'in-x' é seguido por 'out-x' antes do próximo 'in'.
    expect(linhas[0].replace('in-', '')).toBe(linhas[1].replace('out-', ''));
    expect(linhas[2].replace('in-', '')).toBe(linhas[3].replace('out-', ''));
  });

  it('TTL baixo com várias operações seguidas não gera falso "lock perdido"', async () => {
    process.env.WAC_LOCK_TTL_MS = '30';
    const path = join(dir, 'curto.json');
    // Reproduz a corrida: heartbeat renova em voo enquanto fn termina e liberar()
    // apaga o lock; a renovação tardia lia o lock ausente e marcava perdeu=true.
    // O atraso real é deliberado: o heartbeat precisa disparar durante cada fn
    // (cronômetro determinístico não interage com fs/promises reais).
    for (let i = 0; i < 150; i++) {
      await serializarArquivo(path, async () => {
        await writeFile(path, JSON.stringify({ i }));
        await new Promise((r) => setTimeout(r, 5));
      });
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ i });
    }
  }, 10_000);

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
