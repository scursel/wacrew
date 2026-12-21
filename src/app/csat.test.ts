import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CsatColetor, parseRespostaCsatColetor } from './csat.js';
import type { JobEnvio } from './jobs.js';

const AGORA = Date.parse('2026-06-15T12:00:00.000Z');

function jobCsat(parcial: Partial<JobEnvio> = {}): JobEnvio {
  return {
    id: 'job-1',
    tipo: 'csat',
    chave: 'dm-5511999999999',
    slug: 'dm-5511999999999',
    jid: '5511999999999@s.whatsapp.net',
    texto: 'Como foi o atendimento? Responde com uma nota de 1 a 5 por aqui.',
    executarEm: new Date(AGORA).toISOString(),
    estado: 'agendada',
    criadoEm: new Date(AGORA - 60_000).toISOString(),
    criadoPor: 'ana',
    tentativas: 0,
    payload: {
      telefoneCanonico: '5511999999999',
      agente: 'ana',
      departamentoId: 'vendas',
      linha: 'principal',
    },
    ...parcial,
  };
}

describe('CsatColetor', () => {
  let dir = '';
  let csat: CsatColetor;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'csat-col-'));
    csat = new CsatColetor({
      dataDir: dir,
      triageFile: join(dir, '.triage.json'),
      agora: () => AGORA,
    });
  });

  afterEach(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  async function linhas(nome: string): Promise<Array<Record<string, unknown>>> {
    try {
      const raw = await readFile(join(dir, nome), 'utf8');
      return raw
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as Record<string, unknown>);
    } catch {
      return [];
    }
  }

  it('parser: só nota 1–5 com comentário opcional', () => {
    expect(parseRespostaCsatColetor('2')).toEqual({ nota: 2 });
    expect(parseRespostaCsatColetor('5 - ótimo')).toEqual({ nota: 5, comentario: 'ótimo' });
    expect(parseRespostaCsatColetor('10')).toBeNull();
    expect(parseRespostaCsatColetor('quero orçamento')).toBeNull();
  });

  it('grava o envio antes de enviar e a resposta vira nota com alerta ao gestor', async () => {
    await csat.antesDeEnviar(jobCsat());
    expect(await linhas('.csat-envios.jsonl')).toHaveLength(1);

    await expect(
      csat.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '2 - demorou demais' }),
    ).resolves.toBe(true);

    const registros = await linhas('.csat.jsonl');
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({
      slug: 'dm-5511999999999',
      nota: 2,
      comentario: 'demorou demais',
      agente: 'ana',
      departamentoId: 'vendas',
      telefoneCanonico: '5511999999999',
    });

    const envios = await linhas('.csat-envios.jsonl');
    expect(envios).toHaveLength(2);
    expect(envios[1]).toMatchObject({ jobId: 'job-1', nota: 2 });

    const notificacoes = await linhas(join('.equipe', 'notificacoes.jsonl'));
    expect(notificacoes).toHaveLength(1);
    expect(notificacoes[0]).toMatchObject({
      para: '@dono',
      tipo: 'csat',
      slug: 'dm-5511999999999',
    });

    // Segunda resposta: o envio já está respondido, nada novo.
    await expect(csat.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '5' })).resolves.toBe(
      false,
    );
    expect(await linhas('.csat.jsonl')).toHaveLength(1);
    expect(await linhas(join('.equipe', 'notificacoes.jsonl'))).toHaveLength(1);
  });

  it('nota alta grava sem alertar; texto comum e envio vencido (>7d) são ignorados', async () => {
    await csat.antesDeEnviar(jobCsat());
    await expect(
      csat.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: 'quero saber o preço' }),
    ).resolves.toBe(false);
    await expect(csat.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '5' })).resolves.toBe(
      true,
    );
    expect(await linhas(join('.equipe', 'notificacoes.jsonl'))).toHaveLength(0);

    const velho = new CsatColetor({
      dataDir: dir,
      triageFile: join(dir, '.triage.json'),
      agora: () => AGORA + 8 * 24 * 60 * 60_000,
    });
    await csat.antesDeEnviar(jobCsat({ id: 'job-2' }));
    await expect(velho.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '3' })).resolves.toBe(
      false,
    );
  });

  it('resposta CSAT não casa envio de outra linha com mesmo slug', async () => {
    const oficina = new CsatColetor({
      dataDir: dir,
      linhaId: 'oficina',
      triageFile: join(dir, '.triage.json'),
      agora: () => AGORA,
    });
    await csat.antesDeEnviar(jobCsat({ chave: 'dm-5511999999999', slug: 'dm-5511999999999' }));
    // Linha oficina: chave completa `oficina--...` não pode casar o envio da principal.
    await expect(
      oficina.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '2' }),
    ).resolves.toBe(false);
    expect(await linhas('.csat.jsonl')).toHaveLength(0);

    // Envio de chave da oficina não é atribuído à principal pelo mesmo slug.
    await oficina.antesDeEnviar(
      jobCsat({ id: 'job-of', chave: 'oficina--dm-5511999999999', slug: 'dm-5511999999999' }),
    );
    await csat.antesDeEnviar(jobCsat({ id: 'job-principal', respondidoEm: undefined }));
    // A mensagem da oficina casa só o envio `oficina--...`.
    await expect(
      oficina.aoMensagemRecebida({ slug: 'dm-5511999999999', texto: '2' }),
    ).resolves.toBe(true);
    const registros = await linhas('.csat.jsonl');
    expect(registros).toHaveLength(1);
    expect(registros[0]).toMatchObject({ chave: 'oficina--dm-5511999999999' });
  });

  it('recheque cancela quando outro envio ao telefone já saiu', async () => {
    await csat.antesDeEnviar(jobCsat({ id: 'job-outro', criadoEm: new Date(AGORA).toISOString() }));
    await expect(csat.rechecar(jobCsat())).resolves.toBe('csat_ja_perguntado');
    await expect(csat.rechecar(jobCsat({ id: 'job-outro' }))).resolves.toBe('csat_ja_enviado');
    await expect(csat.rechecar(jobCsat({ tipo: 'ausencia', payload: {} }))).resolves.toBeNull();
  });
});
