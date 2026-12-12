import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Manifest do sync (fatia 10): varre os dataDirs do registro — a raiz legada
// mantém os paths de hoje; a Oficina aparece como linhas/oficina/<slug>/…
let tmp: string;
let GET: typeof import('../app/api/sync/manifest/route').GET;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-sync-manifest-'));
  const data = join(tmp, 'data');
  await mkdir(join(data, 'grupo-a'), { recursive: true });
  await mkdir(join(data, 'linhas', 'oficina', 'dm-5511'), { recursive: true });
  await writeFile(join(data, 'grupo-a', 'messages.jsonl'), '{}\n');
  await writeFile(join(data, 'grupo-a', 'audio.txt'), 'não é jsonl');
  await writeFile(join(data, 'linhas', 'oficina', 'dm-5511', 'messages.jsonl'), '{}\n');
  await writeFile(join(data, 'linhas', 'oficina', 'dm-5511', 'reactions.jsonl'), '{}\n');
  await writeFile(join(data, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  }));
  process.env.WAC_DATA_DIR = data;
  vi.stubGlobal('fetch', vi.fn());
  ({ GET } = await import('../app/api/sync/manifest/route'));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(tmp, { recursive: true, force: true });
});

describe('GET /api/sync/manifest multi-linha', () => {
  it('lista os .jsonl da raiz (legado) e os de linhas/<id>/ com o prefixo certo', async () => {
    const res = await GET();
    const body = (await res.json()) as { files: Array<{ path: string }> };
    expect(body.files.map((f) => f.path).sort()).toEqual([
      'grupo-a/messages.jsonl',
      'linhas/oficina/dm-5511/messages.jsonl',
      'linhas/oficina/dm-5511/reactions.jsonl',
    ]);
  });
});
