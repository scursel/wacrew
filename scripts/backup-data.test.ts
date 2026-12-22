import { execFileSync, spawn } from 'node:child_process';
import { appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve('scripts/backup-data.sh');
let raiz: string;

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'wac-backup-'));
});

afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

describe('scripts/backup-data.sh', () => {
  it('gera tar do DATA_DIR, respeita retenção e restaura contagem/últimas mensagens', async () => {
    const dataDir = join(raiz, 'data');
    const destino = join(raiz, 'backups');
    await mkdir(join(dataDir, 'grupo-a', 'image'), { recursive: true });
    const msgs = [
      { id: '1', text: 'primeira', timestamp: '2026-12-01T10:00:00.000Z' },
      { id: '2', text: 'ultima', timestamp: '2026-12-02T10:00:00.000Z' },
    ];
    await writeFile(
      join(dataDir, 'grupo-a', 'messages.jsonl'),
      `${msgs.map((m) => JSON.stringify(m)).join('\n')}\n`,
    );
    await writeFile(join(dataDir, 'grupo-a', 'image', 'foto.jpg'), 'bin');
    // Temporário órfão não deve entrar no backup.
    await writeFile(join(dataDir, 'grupo-a', 'image', '.x.tmp'), 'lixo');

    // 3 backups antigos + 1 novo, máxima 2 => sobram 2.
    await mkdir(destino, { recursive: true });
    for (const n of ['20260101-000000', '20260102-000000', '20260103-000000']) {
      await writeFile(join(destino, `backup-${n}.tar.gz`), 'antigo');
    }
    execFileSync('bash', [SCRIPT, destino, '2'], { env: { ...process.env, DATA_DIR: dataDir } });

    const backups = (await readdir(destino)).filter((f) => f.startsWith('backup-'));
    expect(backups).toHaveLength(2);

    const recente = join(destino, backups.sort().at(-1)!);
    const restore = join(raiz, 'restore');
    await mkdir(restore, { recursive: true });
    execFileSync('tar', ['-xzf', recente, '-C', restore]);

    const extraido = join(restore, 'data', 'grupo-a');
    const linhas = (await readFile(join(extraido, 'messages.jsonl'), 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: string; text: string });
    expect(linhas).toHaveLength(2);
    expect(linhas.at(-1)).toEqual({ id: '2', text: 'ultima', timestamp: '2026-12-02T10:00:00.000Z' });
    expect(await readFile(join(extraido, 'image', 'foto.jpg'), 'utf8')).toBe('bin');
    expect(await readdir(join(extraido, 'image'))).toEqual(['foto.jpg']);
  });

  it('BACKUP_ROOT inclui auth (sessão) e groups.config.json e restaura o volume', async () => {
    const root = join(raiz, 'volume');
    const destino = join(raiz, 'backups-root');
    await mkdir(join(root, 'data', 'grupo-a'), { recursive: true });
    await mkdir(join(root, 'auth', 'oficina'), { recursive: true });
    await writeFile(join(root, 'auth', 'creds.json'), '{"me":{}}');
    await writeFile(join(root, 'auth', 'oficina', 'creds.json'), '{"oficina":true}');
    await writeFile(join(root, 'groups.config.json'), '[{"jid":"x@g.us"}]');
    await writeFile(join(root, 'data', 'grupo-a', 'messages.jsonl'), '{"id":"1"}\n');
    await writeFile(join(root, 'groups.config.json.tmp'), 'lixo');
    await mkdir(join(root, 'tailscale'), { recursive: true });
    await writeFile(join(root, 'tailscale', 'state.json'), 'nao');

    execFileSync('bash', [SCRIPT, destino, '3'], {
      env: { ...process.env, BACKUP_ROOT: root, DATA_DIR: join(root, 'data') },
    });
    const backups = (await readdir(destino)).filter((f) => f.startsWith('backup-'));
    expect(backups).toHaveLength(1);

    const restore = join(raiz, 'restore-root');
    await mkdir(restore, { recursive: true });
    execFileSync('tar', ['-xzf', join(destino, backups[0]), '-C', restore]);

    const base = join(restore, 'volume');
    expect(await readFile(join(base, 'auth', 'creds.json'), 'utf8')).toBe('{"me":{}}');
    expect(await readFile(join(base, 'auth', 'oficina', 'creds.json'), 'utf8')).toBe('{"oficina":true}');
    expect(await readFile(join(base, 'groups.config.json'), 'utf8')).toBe('[{"jid":"x@g.us"}]');
    expect(await readFile(join(base, 'data', 'grupo-a', 'messages.jsonl'), 'utf8')).toContain('"id":"1"');
    await expect(readFile(join(base, 'groups.config.json.tmp'), 'utf8')).rejects.toThrow();
    await expect(readFile(join(base, 'tailscale', 'state.json'), 'utf8')).rejects.toThrow();
  });

  it('não aborta quando messages.jsonl muda durante o tar e ainda gera backup válido', async () => {
    const dataDir = join(raiz, 'data');
    const destino = join(raiz, 'backups');
    const grupo = join(dataDir, 'grupo-a');
    await mkdir(grupo, { recursive: true });
    const arquivo = join(grupo, 'messages.jsonl');
    // Arquivo com alguns MB para o tar levar tempo suficiente e um append
    // acontecer durante a leitura.
    const linha = `${JSON.stringify({ id: 'base', text: 'x'.repeat(200) })}\n`;
    await writeFile(arquivo, linha.repeat(20000));

    const proc = spawn('bash', [SCRIPT, destino, '7'], {
      env: { ...process.env, DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    proc.stderr.on('data', (d: Buffer) => {
      stderr += d.toString();
    });

    let anexando = true;
    let n = 0;
    const escritor = (async () => {
      while (anexando) {
        await appendFile(arquivo, `${JSON.stringify({ id: `nova-${n++}`, text: 'y'.repeat(200) })}\n`);
        await new Promise((r) => setTimeout(r, 5));
      }
    })();

    const resultado = await new Promise<{ code: number | null; sinal: NodeJS.Signals | null }>(
      (resolvePromise) => {
        proc.on('close', (code, sinal) => resolvePromise({ code, sinal }));
      },
    );
    anexando = false;
    await escritor;

    expect(resultado.sinal).toBeNull();
    expect(resultado.code).toBe(0);

    const arquivos = await readdir(destino);
    const backups = arquivos.filter((f) => /^backup-.*\.tar\.gz$/.test(f));
    expect(backups).toHaveLength(1);
    expect(arquivos.filter((f) => f.endsWith('.tmp'))).toEqual([]);

    const listagem = execFileSync('tar', ['-tzf', join(destino, backups[0])], { encoding: 'utf8' });
    expect(listagem).toContain('data/grupo-a/messages.jsonl');
    // Se o tar reportou arquivo alterado, emitimos aviso em stderr sem sujar stdout.
    expect(stderr).not.toContain('erro:');
  }, 10_000);
});
