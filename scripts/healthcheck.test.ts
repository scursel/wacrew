import { spawn } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { planoAtual } from './supervisor.mjs';

const HEALTHCHECK = join(__dirname, 'healthcheck.sh');

function ouvir(): Promise<{ server: Server; porta: number }> {
  return new Promise((resolve) => {
    const server = createServer((_req, res) => {
      res.writeHead(200);
      res.end('ok');
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, porta: typeof addr === 'object' && addr ? addr.port : 0 });
    });
  });
}

function rodarHealthcheck(env: Record<string, string>): Promise<number> {
  return new Promise((resolve) => {
    const proc = spawn('sh', [HEALTHCHECK], {
      env: {
        PATH: process.env.PATH ?? '',
        HOME: process.env.HOME ?? '',
        ...env,
      },
      stdio: 'ignore',
    });
    proc.on('exit', (code) => resolve(code ?? 1));
  });
}

const servidores: Server[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(servidores.map((s) => new Promise((r) => s.close(r))));
  servidores.length = 0;
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs.length = 0;
});

describe('healthcheck.sh — a mesma porta que o supervisor entrega ao coletor', () => {
  it('usa WAC_CONTROL_PORT quando WAC e CONTROL_PORT vêm juntos (env.ts: WAC é o canônico)', async () => {
    const painel = await ouvir();
    const wac = await ouvir();
    const controle = await ouvir();
    servidores.push(painel.server, wac.server, controle.server);
    const dir = await mkdtemp(join(tmpdir(), 'wac-health-'));
    dirs.push(dir);
    // Sem registro: porta efetiva do coletor = a do planoAtual, com CONTROL_PORT
    // espelhado em WAC_CONTROL_PORT na subida do filho (supervisor.mjs).
    const plano = planoAtual({ WAC_CONTROL_PORT: String(wac.porta), CONTROL_PORT: String(controle.porta) });
    const efetiva = Number(plano.coletores[0].env.CONTROL_PORT);
    const code = await rodarHealthcheck({
      PORT: String(painel.porta),
      DATA_DIR: dir,
      WAC_CONTROL_PORT: String(wac.porta),
      CONTROL_PORT: String(controle.porta),
    });
    expect(efetiva).toBe(wac.porta);
    expect(code).toBe(0);
  });

  it('lê a controlPort da linha padrão do registro, ignorando as envs', async () => {
    const painel = await ouvir();
    const linha = await ouvir();
    const envPorta = await ouvir();
    servidores.push(painel.server, linha.server, envPorta.server);
    const dir = await mkdtemp(join(tmpdir(), 'wac-health-reg-'));
    dirs.push(dir);
    await writeFile(
      join(dir, '.linhas.json'),
      JSON.stringify({
        versao: 1,
        linhas: [
          { id: 'principal', rotulo: 'Principal', padrao: true, ativa: true, controlPort: linha.porta, dataDir: 'linhas/principal', authDir: '../auth', groupsConfig: '../groups.json' },
        ],
      }),
      'utf8',
    );
    const code = await rodarHealthcheck({
      PORT: String(painel.porta),
      DATA_DIR: dir,
      WAC_CONTROL_PORT: String(envPorta.porta),
    });
    expect(code).toBe(0);
  });
});

describe('Dockerfile/entrypoint — não-root e healthcheck', () => {
  it('cria usuário dedicado, desce privilégio no entrypoint e mantém o healthcheck por script', async () => {
    const { readFile } = await import('node:fs/promises');
    const dockerfile = await readFile(join(__dirname, '..', 'Dockerfile'), 'utf8');
    const entry = await readFile(join(__dirname, '..', 'docker-entrypoint.sh'), 'utf8');
    expect(dockerfile).toMatch(/useradd .*wacrew/);
    expect(dockerfile).toMatch(/chown .*wacrew.*\/data/);
    expect(entry).toMatch(/gosu wacrew node scripts\/supervisor\.mjs/);
    expect(entry).toMatch(/chown -R wacrew:wacrew \/data/);
  });
});
