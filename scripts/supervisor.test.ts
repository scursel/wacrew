import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const SUPERVISOR = join(__dirname, 'supervisor.mjs');

// Filho falso: registra pid+env num JSON, loga cada subida e sai limpo no
// SIGTERM/SIGINT (gravando o sinal recebido). Nenhum socket real envolvido.
const FAKE = `
import { appendFileSync, writeFileSync } from 'node:fs';
const id = process.env.WAC_LINHA_ID || 'painel';
const logDir = process.env.FAKE_LOG_DIR;
const registro = {
  id,
  pid: process.pid,
  AUTH_DIR: process.env.AUTH_DIR || '',
  DATA_DIR: process.env.DATA_DIR || '',
  GROUPS_CONFIG: process.env.GROUPS_CONFIG || '',
  CONTROL_PORT: process.env.CONTROL_PORT || '',
  WAC_CONTROL_PORT: process.env.WAC_CONTROL_PORT || '',
  WAC_LINHA_ID: process.env.WAC_LINHA_ID || '',
  PAIR_NUMBER: process.env.PAIR_NUMBER || '',
};
writeFileSync(logDir + '/' + id + '-' + process.pid + '.json', JSON.stringify(registro));
appendFileSync(logDir + '/starts.log', id + ' ' + process.pid + '\\n');
for (const sinal of ['SIGTERM', 'SIGINT']) {
  process.on(sinal, () => {
    appendFileSync(logDir + '/terms.log', id + ' ' + process.pid + ' ' + sinal + '\\n');
    process.exit(0);
  });
}
setInterval(() => {}, 1000);
`;

interface Inicio {
  id: string;
  pid: number;
  AUTH_DIR: string;
  DATA_DIR: string;
  GROUPS_CONFIG: string;
  CONTROL_PORT: string;
  WAC_CONTROL_PORT: string;
  WAC_LINHA_ID: string;
  PAIR_NUMBER: string;
}

interface SupervisorHandle {
  proc: ChildProcess;
  sair: Promise<number | null>;
  texto: () => string;
}

let fakeDir = '';
let fakePath = '';
let raiz = '';
let logsDir = '';
let dataDir = '';
let supervisores: SupervisorHandle[] = [];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('planoAtual: contenção por realpath (symlink para fora do volume)', () => {
  it('linha cujo dataDir é symlink para fora do DATA_DIR do painel é pulada', async () => {
    const ctx = await mkdtemp(join(tmpdir(), 'wac-sup-real-'));
    try {
      const painel = join(ctx, 'painel');
      const fora = join(ctx, 'fora');
      mkdirSync(join(painel, 'linhas'), { recursive: true });
      mkdirSync(join(fora, 'oficina'), { recursive: true });
      symlinkSync(join(fora, 'oficina'), join(painel, 'linhas', 'oficina'), 'dir');
      writeFileSync(
        join(painel, '.linhas.json'),
        JSON.stringify({
          versao: 1,
          linhas: [
            {
              id: 'oficina', rotulo: 'Oficina', padrao: true, ativa: true, controlPort: 4325,
              dataDir: 'linhas/oficina', authDir: '../auth-oficina', groupsConfig: '../groups-oficina.json',
            },
          ],
        }),
        'utf8',
      );
      const { planoAtual } = (await import('./supervisor.mjs')) as unknown as {
        planoAtual: (env?: Record<string, string | undefined>) => {
          coletores: Array<{ id: string }>;
          erros: string[];
        };
      };
      const plano = planoAtual({ WAC_DATA_DIR: painel });
      expect(plano.coletores.map((c) => c.id)).not.toContain('oficina');
      expect(plano.erros.join(' ')).toMatch(/realpath|fora/);
    } finally {
      await rm(ctx, { recursive: true, force: true });
    }
  });
});

async function esperarAte(cond: () => boolean, ms = 8000): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout esperando condição');
    await sleep(50);
  }
}

function inicios(id: string): Inicio[] {
  const arq = join(logsDir, 'starts.log');
  if (!existsSync(arq)) return [];
  return readFileSync(arq, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(' '))
    .filter(([d]) => d === id)
    .map(([, pid]) => JSON.parse(readFileSync(join(logsDir, `${id}-${pid}.json`), 'utf8')) as Inicio);
}

async function esperarInicio(id: string, indice = 0): Promise<Inicio> {
  await esperarAte(() => inicios(id).length > indice);
  return inicios(id)[indice];
}

function termos(): string {
  const arq = join(logsDir, 'terms.log');
  return existsSync(arq) ? readFileSync(arq, 'utf8') : '';
}

const vivo = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

function subir(envExtra: Record<string, string>): SupervisorHandle {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    FAKE_LOG_DIR: logsDir,
    COLLECTOR_CMD: `node ${fakePath}`,
    PANEL_CMD: `node ${fakePath}`,
    SUPERVISOR_STAGGER_MS: '0',
    SUPERVISOR_BACKOFF_BASE_MS: '100',
    SUPERVISOR_BACKOFF_MAX_MS: '400',
    SUPERVISOR_STABLE_MS: '60000',
    SUPERVISOR_POLL_MS: '100',
    SUPERVISOR_WATCH_DEBOUNCE_MS: '50',
    SUPERVISOR_SHUTDOWN_TIMEOUT_MS: '2000',
    ...envExtra,
  };
  const proc = spawn(process.execPath, [SUPERVISOR], {
    cwd: join(__dirname, '..'),
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const partes: string[] = [];
  proc.stdout.on('data', (b: Buffer) => partes.push(b.toString()));
  proc.stderr.on('data', (b: Buffer) => partes.push(b.toString()));
  const handle: SupervisorHandle = {
    proc,
    sair: new Promise((res) => proc.on('exit', (code) => res(code))),
    texto: () => partes.join(''),
  };
  supervisores.push(handle);
  return handle;
}

const linha = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  rotulo: id,
  cor: 'accent',
  ultimos4: '',
  ativa: true,
  padrao: false,
  ...extra,
});

function escreverRegistro(linhas: unknown[]): void {
  mkdirSync(dataDir, { recursive: true });
  writeFileSync(join(dataDir, '.linhas.json'), JSON.stringify({ versao: 1, linhas }));
}

const registroDuasLinhas = () => [
  linha('principal', {
    rotulo: 'Principal', padrao: true, controlPort: 4310, dataDir: '.',
    authDir: '../auth', groupsConfig: '../groups.config.json',
  }),
  linha('oficina', {
    rotulo: 'Oficina', controlPort: 4311, dataDir: 'linhas/oficina',
    authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json',
  }),
];

beforeAll(async () => {
  fakeDir = await mkdtemp(join(tmpdir(), 'supervisor-fake-'));
  fakePath = join(fakeDir, 'fake-filho.mjs');
  writeFileSync(fakePath, FAKE);
});

afterAll(async () => {
  await rm(fakeDir, { recursive: true, force: true });
});

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'supervisor-'));
  logsDir = join(raiz, 'logs');
  dataDir = join(raiz, 'data');
  mkdirSync(logsDir, { recursive: true });
  supervisores = [];
});

afterEach(async () => {
  // Filhos do supervisor são líderes de grupo próprio (detached): mata os
  // grupos pelos pids registrados antes de derrubar o supervisor.
  const arq = join(logsDir, 'starts.log');
  if (existsSync(arq)) {
    for (const l of readFileSync(arq, 'utf8').split('\n').filter(Boolean)) {
      const pid = Number(l.split(' ')[1]);
      try { process.kill(-pid, 'SIGKILL'); } catch { /* já morreu */ }
    }
  }
  for (const s of supervisores) {
    try { s.proc.kill('SIGKILL'); } catch { /* já saiu */ }
  }
  await Promise.allSettled(supervisores.map((s) => Promise.race([s.sair, sleep(2000)])));
  supervisores = [];
  await rm(raiz, { recursive: true, force: true });
});

describe('supervisor — 1 linha sem registro (como hoje)', () => {
  it('sobe painel + 1 coletor com as envs do ambiente', async () => {
    subir({
      WAC_DATA_DIR: dataDir,
      DATA_DIR: dataDir,
      AUTH_DIR: join(raiz, 'auth-ambiente'),
      GROUPS_CONFIG: join(raiz, 'grupos-ambiente.json'),
      WAC_GROUPS_CONFIG: join(raiz, 'grupos-ambiente.json'),
      WAC_CONTROL_PORT: '4321',
    });
    const coletor = await esperarInicio('principal');
    expect(coletor.AUTH_DIR).toBe(join(raiz, 'auth-ambiente'));
    expect(coletor.DATA_DIR).toBe(dataDir);
    expect(coletor.GROUPS_CONFIG).toBe(join(raiz, 'grupos-ambiente.json'));
    expect(coletor.CONTROL_PORT).toBe('4321');
    const painel = await esperarInicio('painel');
    expect(painel.WAC_LINHA_ID).toBe('');
    expect(inicios('principal')).toHaveLength(1);
  }, 20000);

  it('derrubar o painel não derruba o coletor', async () => {
    subir({ WAC_DATA_DIR: dataDir });
    const coletor = await esperarInicio('principal');
    const painel1 = await esperarInicio('painel');
    process.kill(painel1.pid, 'SIGKILL');
    const painel2 = await esperarInicio('painel', 1);
    expect(painel2.pid).not.toBe(painel1.pid);
    expect(inicios('principal')).toHaveLength(1);
    expect(vivo(coletor.pid)).toBe(true);
    expect(termos()).not.toContain('principal');
  }, 20000);

  it('SIGTERM no supervisor encerra os filhos limpo e sai 0', async () => {
    const sup = subir({ WAC_DATA_DIR: dataDir });
    await esperarInicio('principal');
    await esperarInicio('painel');
    sup.proc.kill('SIGTERM');
    const codigo = await Promise.race([sup.sair, sleep(8000).then(() => 'timeout' as const)]);
    expect(codigo).toBe(0);
    await esperarAte(() => termos().includes('principal') && termos().includes('painel'));
  }, 20000);

  it('lock: segunda instância sai com erro e a primeira segue', async () => {
    subir({ WAC_DATA_DIR: dataDir });
    const coletor = await esperarInicio('principal');
    const segundo = subir({ WAC_DATA_DIR: dataDir });
    const codigo = await Promise.race([segundo.sair, sleep(8000).then(() => 'timeout' as const)]);
    expect(codigo).not.toBe(0);
    expect(segundo.texto()).toContain('já existe um supervisor');
    expect(vivo(coletor.pid)).toBe(true);
    expect(inicios('principal')).toHaveLength(1);
  }, 20000);
});

describe('supervisor — registro com 2 linhas', () => {
  it('cada coletor recebe AUTH_DIR/DATA_DIR/CONTROL_PORT/GROUPS_CONFIG da sua linha', async () => {
    escreverRegistro(registroDuasLinhas());
    // PAIR_NUMBER global: só a padrão pode herdá-lo (as demais pareiam pela UI).
    // WAC_CONTROL_PORT global (4310, como no compose) NÃO pode vazar: ele tem
    // precedência sobre CONTROL_PORT no coletor e colidiria todas as linhas na 4310.
    subir({ WAC_DATA_DIR: dataDir, PAIR_NUMBER: '5511999999999', WAC_CONTROL_PORT: '4310' }); // sem AUTH_DIR/DATA_DIR de coletor: vale o registro
    const principal = await esperarInicio('principal');
    expect(principal.PAIR_NUMBER).toBe('5511999999999');
    expect(principal.DATA_DIR).toBe(dataDir);
    expect(principal.AUTH_DIR).toBe(join(raiz, 'auth'));
    expect(principal.GROUPS_CONFIG).toBe(join(raiz, 'groups.config.json'));
    expect(principal.CONTROL_PORT).toBe('4310');
    expect(principal.WAC_CONTROL_PORT).toBe('4310');

    const oficina = await esperarInicio('oficina');
    expect(oficina.DATA_DIR).toBe(join(dataDir, 'linhas', 'oficina'));
    expect(oficina.AUTH_DIR).toBe(join(raiz, 'auth', 'oficina'));
    expect(oficina.GROUPS_CONFIG).toBe(join(raiz, 'groups-oficina.config.json'));
    expect(oficina.CONTROL_PORT).toBe('4311');
    expect(oficina.WAC_CONTROL_PORT).toBe('4311');
    expect(oficina.WAC_LINHA_ID).toBe('oficina');
    expect(oficina.PAIR_NUMBER).toBe('');
  }, 20000);

  it('matar um coletor reinicia só ele', async () => {
    escreverRegistro(registroDuasLinhas());
    subir({ WAC_DATA_DIR: dataDir });
    const principal = await esperarInicio('principal');
    const oficina1 = await esperarInicio('oficina');
    const painel = await esperarInicio('painel');

    process.kill(oficina1.pid, 'SIGKILL');
    const oficina2 = await esperarInicio('oficina', 1);
    expect(oficina2.pid).not.toBe(oficina1.pid);
    expect(inicios('principal')).toHaveLength(1);
    expect(inicios('painel')).toHaveLength(1);
    expect(vivo(principal.pid)).toBe(true);
    expect(vivo(painel.pid)).toBe(true);
    expect(termos()).not.toContain('principal');
    expect(termos()).not.toContain('painel');
  }, 20000);

  it('observa o registro: linha criada sobe, desativada para (sem reiniciar)', async () => {
    subir({ WAC_DATA_DIR: dataDir });
    const principal = await esperarInicio('principal');
    await esperarInicio('painel');

    escreverRegistro(registroDuasLinhas());
    const oficina = await esperarInicio('oficina');
    expect(oficina.CONTROL_PORT).toBe('4311');
    // F12: saindo do ambiente (auth relativo ao repo) para o registro (auth
    // relativo ao DATA_DIR), a env da principal muda e ela reinicia uma vez.
    expect(inicios('principal').length).toBeGreaterThanOrEqual(1);

    const duas = registroDuasLinhas();
    duas[1] = { ...duas[1], ativa: false };
    escreverRegistro(duas);
    await esperarAte(() => termos().includes(`oficina ${oficina.pid} SIGTERM`));
    await sleep(600);
    expect(inicios('oficina')).toHaveLength(1); // desativada: não volta
    expect(vivo((inicios('principal').at(-1) ?? principal).pid)).toBe(true);
  }, 20000);

  it('registro com porta duplicada pula a linha ruim e mantém a principal', async () => {
    const duas = registroDuasLinhas();
    duas[1] = { ...duas[1], controlPort: 4310 };
    escreverRegistro(duas);
    const sup = subir({ WAC_DATA_DIR: dataDir });
    const principal = await esperarInicio('principal');
    await sleep(600);
    expect(inicios('oficina')).toHaveLength(0);
    expect(vivo(principal.pid)).toBe(true);
    expect(sup.texto()).toContain('duplicada');
  }, 20000);
});
