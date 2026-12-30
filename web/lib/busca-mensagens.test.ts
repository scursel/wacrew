import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buscarMensagens } from './busca-mensagens';

let dataDir: string;

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wac-busca-'));
  await mkdir(join(dataDir, 'oficina', 'transcripts'), { recursive: true });
  await mkdir(join(dataDir, 'dm-5511999999999'), { recursive: true });

  await writeFile(
    join(dataDir, 'oficina', 'messages.jsonl'),
    [
      JSON.stringify({
        id: 'm1',
        group: 'Oficina Central',
        senderName: 'João',
        fromMe: false,
        timestamp: '2026-11-25T10:00:00.000Z',
        text: 'Preciso trocar a embreagem e alinhamento',
        mediaPath: null,
      }),
      JSON.stringify({
        id: 'm2',
        group: 'Oficina Central',
        senderName: 'Você',
        fromMe: true,
        timestamp: '2026-11-26T09:00:00.000Z',
        text: '',
        mediaPath: 'oficina/audio/a1.ogg',
      }),
      JSON.stringify({
        id: 'm4',
        group: 'Oficina Central',
        senderName: 'Você',
        fromMe: true,
        ator: 'painel',
        usuario: 'bia',
        timestamp: '2026-11-26T10:00:00.000Z',
        text: 'seguimento do serviço',
        mediaPath: null,
      }),
    ].join('\n'),
  );
  await writeFile(join(dataDir, 'oficina', 'transcripts', 'a1.ogg.txt'), 'Orçamento de suspensão aprovado');

  await writeFile(
    join(dataDir, 'dm-5511999999999', 'messages.jsonl'),
    JSON.stringify({
      id: 'm3',
      group: 'Carlos',
      senderName: 'Carlos',
      fromMe: false,
      timestamp: '2026-11-26T11:00:00.000Z',
      text: 'Bom dia, revisão embreagem',
      mediaPath: null,
    }),
  );
});

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

describe('buscarMensagens', () => {
  it('busca em mensagens e transcrições ignorando acentos e ordena do mais novo ao mais antigo', async () => {
    const res = await buscarMensagens({ q: 'embreagem', dataDir });
    expect(res.total).toBe(2);
    expect(res.resultados.map((r) => r.id)).toEqual(['m3', 'm1']);

    const trans = await buscarMensagens({ q: 'orcamento', dataDir });
    expect(trans.total).toBe(1);
    expect(trans.resultados[0]).toMatchObject({ id: 'm2', source: 'transcricao' });
  });

  it('preserva o carimbo de autoria no resultado de envio da própria conta (a exibição aplica por leitor)', async () => {
    const res = await buscarMensagens({ q: 'seguimento', dataDir });
    expect(res.total).toBe(1);
    expect(res.resultados[0]).toMatchObject({
      id: 'm4',
      fromMe: true,
      senderName: 'Você',
      ator: 'painel',
      usuario: 'bia',
    });
    // Recebida não leva carimbo de envio próprio.
    const recebida = await buscarMensagens({ q: 'embreagem', dataDir });
    const m1 = recebida.resultados.find((r) => r.id === 'm1');
    expect(m1?.fromMe).toBe(false);
    expect(m1?.ator).toBeUndefined();
    expect(m1?.usuario).toBeUndefined();
  });

  it('filtra por slug, allowedSlugs e paginação', async () => {
    const porSlug = await buscarMensagens({ q: 'embreagem', slug: 'oficina', dataDir });
    expect(porSlug.total).toBe(1);
    expect(porSlug.resultados[0]?.id).toBe('m1');

    const restrito = await buscarMensagens({
      q: 'embreagem',
      allowedSlugs: new Set(['oficina']),
      dataDir,
    });
    expect(restrito.total).toBe(1);

    const pag = await buscarMensagens({ q: 'embreagem', limit: 1, offset: 1, dataDir });
    expect(pag.total).toBe(2);
    expect(pag.resultados.map((r) => r.id)).toEqual(['m1']);
  });

  it('acha veículo por placa parcial e respeita o filtro de slug', async () => {
    await writeFile(
      join(dataDir, '.contatos-crm.json'),
      JSON.stringify({
        'dm-5511999999999': {
          id: 'dm-5511999999999',
          nome: 'Carlos',
          telefone: '5511999999999',
          veiculos: [{ id: 'v1', placaNormalizada: 'ABC1D23', modelo: 'Civic', atualizadoEm: '2026-01-01T00:00:00.000Z' }],
          atualizadoEm: '2026-01-01T00:00:00.000Z',
        },
      }),
    );
    const res = await buscarMensagens({ q: 'abc-1d', dataDir });
    expect(res.veiculos).toEqual([
      { id: 'dm-5511999999999', slug: 'dm-5511999999999', nome: 'Carlos', placa: 'ABC1D23', modelo: 'Civic' },
    ]);
    const filtrado = await buscarMensagens({ q: 'ABC1D23', slug: 'oficina', dataDir });
    expect(filtrado.veiculos).toEqual([]);
  });
});
