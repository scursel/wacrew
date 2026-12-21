import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chavesCrm, ehOptOut, estaComOptOut, registrarOptOut } from './optout.js';

describe('opt-out de pós-venda (coletor)', () => {
  let dir: string;
  let arquivo: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-optout-'));
    arquivo = join(dir, '.contatos-crm.json');
    await writeFile(
      arquivo,
      JSON.stringify({
        'oficina--dm-5511': {
          id: 'oficina--dm-5511',
          nome: 'Maria',
          telefone: '5511',
          veiculos: [],
        },
        'dm-5511': { id: 'dm-5511', nome: 'Maria', telefone: '5511', veiculos: [] },
      }),
      'utf8',
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('ehOptOut só casa a palavra inteira', () => {
    for (const t of ['SAIR', 'sair!', ' parar ', 'stop']) expect(ehOptOut(t), t).toBe(true);
    for (const t of ['quero sair', 'parei aqui', '']) expect(ehOptOut(t), t).toBe(false);
  });

  it('registra na ficha da chave composta primeiro; idempotente', async () => {
    expect(await estaComOptOut(arquivo, chavesCrm('dm-5511', 'oficina'))).toBe(false);
    expect(
      await registrarOptOut(arquivo, chavesCrm('dm-5511', 'oficina'), '2026-12-14T14:00:00.000Z'),
    ).toBe(true);
    const crm = JSON.parse(await readFile(arquivo, 'utf8')) as Record<
      string,
      { posVendaOptOutEm?: string }
    >;
    expect(crm['oficina--dm-5511']?.posVendaOptOutEm).toBe('2026-12-14T14:00:00.000Z');
    expect(crm['dm-5511']?.posVendaOptOutEm).toBeUndefined();
    expect(
      await registrarOptOut(arquivo, chavesCrm('dm-5511', 'oficina'), '2026-12-15T14:00:00.000Z'),
    ).toBe(false);
    expect(await estaComOptOut(arquivo, chavesCrm('dm-5511', 'principal'))).toBe(false);
  });

  it('SAIR propaga para irmãos LID/telefone da MESMA linha (não cruza linhas)', async () => {
    await writeFile(
      join(dir, '.contacts.json'),
      JSON.stringify({
        contacts: {
          '40000000000001': { lid: '40000000000001', phone: '5511987650001' },
          '5511987650001': { phone: '5511987650001' },
        },
      }),
      'utf8',
    );
    await writeFile(
      arquivo,
      JSON.stringify({
        'oficina--dm-40000000000001': {
          id: 'oficina--dm-40000000000001',
          nome: 'Maria',
          veiculos: [],
        },
        'oficina--dm-5511987650001': {
          id: 'oficina--dm-5511987650001',
          nome: 'Maria',
          veiculos: [],
        },
        'dm-5511987650001': { id: 'dm-5511987650001', nome: 'Maria', veiculos: [] },
        'outra--dm-5511987650001': { id: 'outra--dm-5511987650001', nome: 'Maria', veiculos: [] },
      }),
      'utf8',
    );
    expect(
      await registrarOptOut(
        arquivo,
        chavesCrm('dm-40000000000001', 'oficina'),
        '2026-12-14T14:00:00.000Z',
      ),
    ).toBe(true);
    const crm = JSON.parse(await readFile(arquivo, 'utf8')) as Record<
      string,
      { posVendaOptOutEm?: string }
    >;
    expect(crm['oficina--dm-40000000000001']?.posVendaOptOutEm).toBe('2026-12-14T14:00:00.000Z');
    expect(crm['oficina--dm-5511987650001']?.posVendaOptOutEm).toBe('2026-12-14T14:00:00.000Z');
    expect(crm['dm-5511987650001']?.posVendaOptOutEm).toBeUndefined();
    expect(crm['outra--dm-5511987650001']?.posVendaOptOutEm).toBeUndefined();
    expect(await estaComOptOut(arquivo, chavesCrm('dm-5511987650001', 'oficina'))).toBe(true);
    expect(await estaComOptOut(arquivo, chavesCrm('dm-5511987650001', 'principal'))).toBe(false);
    expect(await estaComOptOut(arquivo, chavesCrm('dm-5511987650001', 'outra'))).toBe(false);
  });

  it('sem contato correspondente: nada grava e nada lança', async () => {
    expect(await registrarOptOut(arquivo, ['dm-9999'], '2026-12-14T14:00:00.000Z')).toBe(false);
    expect(
      await registrarOptOut(join(dir, 'nao-existe.json'), ['dm-1'], '2026-12-14T14:00:00.000Z'),
    ).toBe(false);
  });
});
