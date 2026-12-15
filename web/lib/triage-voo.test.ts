import { describe, expect, it, vi } from 'vitest';

// Voo de leitura versionado (auditoria item 3): stat/readFile controlados —
// a primeira leitura fica pendurada numa versão antiga enquanto o arquivo
// troca de versão; a leitura seguinte NÃO pode herdar o voo velho.
const fs = vi.hoisted(() => ({
  versao: { mtimeMs: 1, size: 10 },
  corpo: '{"resolved":{"g":"v1"}}',
  adiado: null as null | { promessa: Promise<string>; resolver: (v: string) => void },
  leituras: 0,
}));

vi.mock('node:fs/promises', () => ({
  stat: vi.fn(async () => ({ mtimeMs: fs.versao.mtimeMs, size: fs.versao.size })),
  readFile: vi.fn(async () => {
    fs.leituras += 1;
    if (fs.adiado) return fs.adiado.promessa;
    return fs.corpo;
  }),
  mkdir: vi.fn(async () => {}),
  rename: vi.fn(async () => {}),
  writeFile: vi.fn(async () => {}),
}));

const { readTriage } = await import('./triage');

const corpo = (marca: string) => `{"resolved":{"g":"${marca}"}}`;

describe('readTriage: voo compartilhado só dentro da mesma versão do arquivo', () => {
  it('troca de versão durante o voo não compartilha; cache novo não é sobrescrito pelo voo velho', async () => {
    // Voo v1 pendurado no primeiro readFile.
    let resolverAdiado!: (v: string) => void;
    fs.adiado = { promessa: new Promise<string>((res) => { resolverAdiado = res; }), resolver: resolverAdiado };
    fs.versao = { mtimeMs: 1, size: 10 };
    const p1 = readTriage();
    await vi.waitFor(() => expect(fs.leituras).toBe(1));

    // Mesma versão: compartilha o voo (nenhuma leitura nova).
    const p1b = readTriage();
    await Promise.resolve();
    expect(fs.leituras).toBe(1);

    // Versão nova: lê de novo na hora, sem esperar o voo velho.
    fs.versao = { mtimeMs: 2, size: 11 };
    fs.corpo = corpo('v2');
    fs.adiado = null;
    const p2 = readTriage();
    expect((await p2).resolved.g).toBe('v2');
    expect(fs.leituras).toBe(2);

    // O voo velho termina depois: entrega v1 ao chamador dele, mas o cache fica com v2.
    resolverAdiado(corpo('v1'));
    expect((await p1).resolved.g).toBe('v1');
    expect((await p1b).resolved.g).toBe('v1');
    fs.corpo = corpo('v3-que-nao-deve-ser-lido');
    expect((await readTriage()).resolved.g).toBe('v2');
    expect(fs.leituras).toBe(2);
  });
});
