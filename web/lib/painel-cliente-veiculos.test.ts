import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lerContatosCrm, salvarContatoCrm, salvarVeiculosDoContato, sanitizarVeiculos } from './contatos-crm';

/**
 * Item 02/07: duas linhas com mesmo id local não se misturam na resolução
 * preferindo a chave completa; sanitizarVeiculos mantém um único principal.
 */
describe('veículos: linha e principal', () => {
  let dir = '';
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-painel-vei-'));
  });
  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it('dois contatos com mesmo slug local em chaves compostas ficam isolados', async () => {
    await salvarContatoCrm(
      {
        id: 'oficina--dm-1',
        nome: 'Oficina',
        telefone: '1',
        email: 'oficina@ex.com',
        veiculos: [{ id: 'a', placaNormalizada: 'ABC1D23', modelo: 'Civic', principal: true, atualizadoEm: '' }],
      },
      dir,
    );
    await salvarContatoCrm(
      {
        id: 'pneus--dm-1',
        nome: 'Pneus',
        telefone: '1',
        email: 'pneus@ex.com',
        veiculos: [{ id: 'b', placaNormalizada: 'XYZ9876', modelo: 'Gol', principal: true, atualizadoEm: '' }],
      },
      dir,
    );
    const mapa = await lerContatosCrm(dir);
    expect(mapa['oficina--dm-1']?.email).toBe('oficina@ex.com');
    expect(mapa['pneus--dm-1']?.email).toBe('pneus@ex.com');
    expect(mapa['dm-1']).toBeUndefined();

    const salvo = await salvarVeiculosDoContato(
      {
        ids: ['oficina--dm-1'],
        id: 'oficina--dm-1',
        veiculos: [{ id: 'a', placaNormalizada: 'ABC1D23', modelo: 'Civic Touring', principal: true }],
      },
      dir,
    );
    expect(salvo.id).toBe('oficina--dm-1');
    expect((await lerContatosCrm(dir))['pneus--dm-1']?.veiculos?.[0]?.modelo).toBe('Gol');
  });

  it('sanitizarVeiculos (semântica compartilhada): com dois principais, fica o primeiro', () => {
    const lista = sanitizarVeiculos([
      { id: 'a', placaNormalizada: 'ABC1D23', modelo: 'Civic', principal: true },
      { id: 'b', placaNormalizada: 'XYZ9876', modelo: 'Gol', principal: true },
    ]);
    expect(lista.filter((v) => v.principal)).toHaveLength(1);
    expect(lista.find((v) => v.principal)?.id).toBe('a');
  });

  it('lista enviada pela UI com só o segundo principal preserva essa escolha', () => {
    const lista = sanitizarVeiculos([
      { id: 'a', placaNormalizada: 'ABC1D23', modelo: 'Civic', principal: false },
      { id: 'b', placaNormalizada: 'XYZ9876', modelo: 'Gol', principal: true },
    ]);
    expect(lista.find((v) => v.principal)?.id).toBe('b');
  });
});
