import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * F5: mídia/avatar da 2ª linha servidos pela rota do dono (antes: 404 em tudo
 * porque o portão só aceitava 2–3 segmentos). A fixture imita a instalação:
 * registro de 2 linhas + arquivo em `linhas/oficina/<slug>/image/`.
 */
let tmp: string;
let dataDir: string;
let GET: typeof import('../app/api/media/[...path]/route').GET;

const registro = {
  versao: 1,
  linhas: [
    {
      id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '',
      controlPort: 4310, dataDir: '.', authDir: '../auth',
      groupsConfig: '../groups.config.json', padrao: true, ativa: true,
    },
    {
      id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '',
      controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina',
      groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true,
    },
  ],
};

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wac-midia-rota-'));
  dataDir = join(tmp, 'data');
  await mkdir(join(dataDir, 'linhas', 'oficina', 'dm-5511', 'image'), { recursive: true });
  await mkdir(join(dataDir, 'dm-5511', 'audio'), { recursive: true });
  await writeFile(join(dataDir, '.linhas.json'), JSON.stringify(registro));
  await writeFile(join(dataDir, 'linhas', 'oficina', 'dm-5511', 'image', 'foto.jpg'), Buffer.from('jpeg-oficina'));
  await writeFile(join(dataDir, 'linhas', 'oficina', 'dm-5511', 'avatar.jpg'), Buffer.from('avatar-oficina'));
  await writeFile(join(dataDir, 'dm-5511', 'audio', 'nota.ogg'), Buffer.from('ogg-principal'));
  process.env.WAC_DATA_DIR = dataDir;
  GET = (await import('../app/api/media/[...path]/route')).GET;
});

afterAll(async () => {
  delete process.env.WAC_DATA_DIR;
  await rm(tmp, { recursive: true, force: true });
});

const pedir = (path: string[]) =>
  GET(new Request('http://localhost/api/media'), { params: Promise.resolve({ path }) });

describe('GET /api/media multi-linha', () => {
  it('serve imagem da Oficina (5 segmentos)', async () => {
    const res = await pedir(['linhas', 'oficina', 'dm-5511', 'image', 'foto.jpg']);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('jpeg-oficina');
  });

  it('serve avatar da Oficina (4 segmentos)', async () => {
    const res = await pedir(['linhas', 'oficina', 'dm-5511', 'avatar.jpg']);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('avatar-oficina');
  });

  it('1 linha legada continua servindo igual', async () => {
    const res = await pedir(['dm-5511', 'audio', 'nota.ogg']);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('ogg-principal');
  });

  it('histórico da Oficina continua fora (404)', async () => {
    const res = await pedir(['linhas', 'oficina', 'dm-5511', 'messages.jsonl']);
    expect(res.status).toBe(404);
  });
});
