import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Cadastro de linhas (fatia 8): criar grava o registro (o supervisor vigia e
// sobe o coletor), saúde por linha junta porta viva + status, padrão não desativa.
let tmp: string;
let dataDir: string;
let rotas: typeof import('../app/api/linhas/route');
let coletorVivo = false;

const pedido = (method: string, body?: unknown) =>
  new Request('http://localhost/api/linhas', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-linhas-rota-'));
  dataDir = join(tmp, 'data');
  await mkdir(dataDir, { recursive: true });
  process.env.WAC_DATA_DIR = dataDir;
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (!coletorVivo) throw new Error('ECONNREFUSED');
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }));
  rotas = await import('../app/api/linhas/route');
});

beforeEach(() => {
  coletorVivo = false;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await rm(tmp, { recursive: true, force: true });
});

describe('GET /api/linhas', () => {
  it('sem registro devolve a principal sintetizada (1 linha, como hoje)', async () => {
    const res = await rotas.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { linhas: Array<{ id: string; saude: string }> };
    expect(body.linhas).toHaveLength(1);
    expect(body.linhas[0]).toMatchObject({ id: 'principal', saude: 'coletor-fora' });
  });
});

describe('POST /api/linhas', () => {
  it('cria a linha no registro com porta livre e pastas próprias', async () => {
    const res = await rotas.POST(pedido('POST', { rotulo: 'Oficina', ultimos4: '9876' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { linha: { id: string; controlPort: number; dataDir: string } };
    expect(body.linha).toMatchObject({ id: 'oficina', controlPort: 4311, dataDir: 'linhas/oficina', ultimos4: '9876' });

    const registro = JSON.parse(await readFile(join(dataDir, '.linhas.json'), 'utf8')) as {
      linhas: Array<{ id: string; padrao: boolean }>;
    };
    expect(registro.linhas.map((l) => l.id)).toEqual(['principal', 'oficina']);
    expect(registro.linhas[0].padrao).toBe(true);
    // groups.config inicial da linha criado (vazio), pastas existem.
    expect(await readFile(join(tmp, 'groups-oficina.config.json'), 'utf8')).toBe('[]\n');
  });

  it('rótulo vazio é recusado', async () => {
    const res = await rotas.POST(pedido('POST', { rotulo: '  ' }));
    expect(res.status).toBe(400);
  });

  it('criar de novo com o mesmo rótulo gera id único, não colide', async () => {
    const res = await rotas.POST(pedido('POST', { rotulo: 'Oficina' }));
    expect(res.status).toBe(201);
    const body = (await res.json()) as { linha: { id: string; controlPort: number } };
    expect(body.linha.id).toBe('oficina-2');
    expect(body.linha.controlPort).toBe(4312);
  });
});

describe('PATCH /api/linhas + saúde', () => {
  it('desativa a linha (o supervisor para o coletor dela) e ativa de novo', async () => {
    const off = await rotas.PATCH(pedido('PATCH', { id: 'oficina', ativa: false }));
    expect(off.status).toBe(200);
    expect((await off.json()) as { linha: { ativa: boolean; saude: string } }).toMatchObject({
      linha: { ativa: false, saude: 'desativada' },
    });
    const on = await rotas.PATCH(pedido('PATCH', { id: 'oficina', ativa: true, rotulo: 'Oficina Central' }));
    expect((await on.json()) as { linha: { ativa: boolean; rotulo: string } }).toMatchObject({
      linha: { ativa: true, rotulo: 'Oficina Central' },
    });
  });

  it('a linha padrão não pode ser desativada', async () => {
    const res = await rotas.PATCH(pedido('PATCH', { id: 'principal', ativa: false }));
    expect(res.status).toBe(400);
  });

  it('saúde conectada: porta viva + status open do coletor da linha', async () => {
    const dirOficina = join(dataDir, 'linhas', 'oficina');
    await mkdir(dirOficina, { recursive: true });
    await writeFile(join(dirOficina, '.collector-status.json'), JSON.stringify({ connection: 'open', qr: null }));
    coletorVivo = true;
    const res = await rotas.GET();
    const body = (await res.json()) as { linhas: Array<{ id: string; saude: string }> };
    expect(body.linhas.find((l) => l.id === 'oficina')?.saude).toBe('conectada');
  });
});
