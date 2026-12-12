import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let tmp: string;
let c: typeof import('./catalogo');
beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'catalogo-'));
  process.env.WAC_DATA_DIR = tmp;
  c = await import('./catalogo');
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('catálogo (store)', () => {
  it('salva, atualiza mantendo id e remove', async () => {
    const item = await c.salvarItemCatalogo({ servico: 'Pneu', categoria: 'pneu', medida: '2055516', marca: 'Michelin', tipoPreco: 'fechado', precoCentavos: 54900 });
    expect(item.medida).toBe('205/55 R16');
    expect(item.atualizadoEm).toBeTruthy();

    const atualizado = await c.salvarItemCatalogo({ id: item.id, servico: 'Pneu', categoria: 'pneu', medida: '205/55 R16', marca: 'Michelin', tipoPreco: 'a_partir_de', precoCentavos: 49900 });
    expect(atualizado.id).toBe(item.id);
    expect(atualizado.tipoPreco).toBe('a_partir_de');

    expect(await c.removerItemCatalogo(item.id)).toBe(true);
    expect(await c.removerItemCatalogo(item.id)).toBe(false);
    expect(await c.lerCatalogo()).toEqual([]);
  });

  it('recusa fechado sem preço e aceita consultar sem preço', async () => {
    await expect(c.salvarItemCatalogo({ servico: 'Freio', tipoPreco: 'fechado' })).rejects.toThrow(/preço/);
    const consulta = await c.salvarItemCatalogo({ servico: 'Freio', categoria: 'freios', tipoPreco: 'consultar' });
    expect(consulta.precoCentavos).toBeUndefined();
    expect(c.textoPrecoItem(consulta)).toContain('preço sob consulta');
  });

  it('importa CSV casando por serviço+medida+marca', async () => {
    const r = await c.importarCsvCatalogo('servico,categoria,medida,marca,tipo_preco,preco\nPneu,pneu,205/55 R16,Michelin,a partir de,499.00\nAlinhamento 3D,alinhamento,,,fechado,120.00\n');
    expect(r.erros).toEqual([]);
    expect(r.criados).toBe(2);
    const r2 = await c.importarCsvCatalogo('servico,categoria,medida,marca,tipo_preco,preco\nPneu,pneu,2055516,Michelin,fechado,549.00\n');
    expect(r2.atualizados).toBe(1);
    expect((await c.lerCatalogo()).find((i) => i.servico === 'Alinhamento 3D')?.precoCentavos).toBe(12000);
  });
});
