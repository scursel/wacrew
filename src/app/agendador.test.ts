import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecusaEnvio } from '../humano/fila-core.js';
import { Agendador } from './agendador.js';
import { CsatColetor } from './csat.js';
import { ErroDefinitivo, JobsStore } from './jobs.js';

const AGORA = Date.parse('2026-06-15T12:00:00.000Z');

describe('Agendador', () => {
  let dir = '';
  let agora = AGORA;
  let jobs: JobsStore;
  let csat: CsatColetor;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-agendador-'));
    agora = AGORA;
    jobs = new JobsStore(dir, () => agora);
    await jobs.carregar();
    csat = new CsatColetor({
      dataDir: dir,
      triageFile: join(dir, '.triage.json'),
      agora: () => agora,
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function novoJobCsat(): Promise<string> {
    const j = await jobs.criar({
      tipo: 'csat',
      chave: 'dm-5511999999999',
      slug: 'dm-5511999999999',
      jid: '5511999999999@s.whatsapp.net',
      texto: 'Como foi o atendimento? Responde com uma nota de 1 a 5.',
      executarEm: new Date(agora).toISOString(),
      estado: 'agendada',
      payload: { telefoneCanonico: '5511999999999', agente: 'ana' },
    });
    return j.id;
  }

  it('fila recusa o CSAT: não marca envio e o retry consegue enviar', async () => {
    const id = await novoJobCsat();
    const enfileirar = vi
      .fn()
      .mockRejectedValueOnce(new RecusaEnvio('anti-flood: ritmo do chat'))
      .mockResolvedValue({ ticket: { id: 't-1' } });
    const agendador = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: (job) => csat.rechecar(job),
      antesDeEnviar: (job) => csat.antesDeEnviar(job),
      agora: () => agora,
    });

    await agendador.tick();
    expect(jobs.buscar(id)).toMatchObject({ estado: 'agendada', tentativas: 1 });
    expect(await readFile(join(dir, '.csat-envios.jsonl'), 'utf8').catch(() => '')).toBe('');

    agora += 61 * 60_000;
    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(2);
    expect(jobs.buscar(id)?.estado).toBe('enviada');
    const envios = (await readFile(join(dir, '.csat-envios.jsonl'), 'utf8'))
      .split('\n')
      .filter((l) => l.trim());
    expect(envios).toHaveLength(1);
    expect(JSON.parse(envios[0] as string)).toMatchObject({ jobId: id });
  });

  it('job com executarEm inválido vira falha definitiva em vez de ficar preso', async () => {
    const id = await novoJobCsat();
    await jobs.marcar(id, { executarEm: 'data-que-nao-parseia' });
    const enfileirar = vi.fn();
    const aoFalhar = vi.fn();
    const agendador = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: (job) => csat.rechecar(job),
      aoFalhar,
      agora: () => agora,
    });

    await agendador.tick();
    expect(jobs.buscar(id)).toMatchObject({
      estado: 'falha',
      motivoCancelamento: 'executarEm_invalido',
    });
    expect(enfileirar).not.toHaveBeenCalled();
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(jobs.listar('agendada')).toHaveLength(0);
  });

  it('criar e aprovar recusam executarEm inválido', async () => {
    await expect(
      jobs.criar({
        tipo: 'csat',
        chave: 'dm-1',
        slug: 'dm-1',
        jid: '5511@s.whatsapp.net',
        texto: 'oi',
        executarEm: 'invalido',
      }),
    ).rejects.toThrow(/executarEm inválido/);
    const id = await novoJobCsat();
    await jobs.dispensar(id);
    const j = await jobs.criar({
      tipo: 'csat',
      chave: 'dm-1',
      slug: 'dm-1',
      jid: '5511@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
    });
    await expect(jobs.aprovar(j.id, 'tambem-invalido')).rejects.toThrow(/executarEm inválido/);
  });

  it('erro transitório reagenda com backoff e tenta de novo', async () => {
    const id = await novoJobCsat();
    const enfileirar = vi
      .fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValue({ ticket: { id: 't-1' } });
    const agendador = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: (job) => csat.rechecar(job),
      agora: () => agora,
    });

    await agendador.tick();
    expect(jobs.buscar(id)).toMatchObject({
      estado: 'agendada',
      tentativas: 1,
      executarEm: new Date(agora + 60_000).toISOString(),
    });

    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(1);
    agora += 61_000;
    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(2);
    expect(jobs.buscar(id)?.estado).toBe('enviada');
  });

  it('erro classificado como definitivo não tenta de novo', async () => {
    const id = await novoJobCsat();
    const enfileirar = vi.fn().mockRejectedValue(new ErroDefinitivo('payload inválido'));
    const agendador = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: (job) => csat.rechecar(job),
      agora: () => agora,
    });

    await agendador.tick();
    expect(jobs.buscar(id)?.estado).toBe('falha');
    expect(jobs.listar('agendada')).toHaveLength(0);
    agora += 10 * 60_000;
    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(1);
  });

  it('job em enviando no disco após reinício vira falha incerta e não é reenviado', async () => {
    const id = await novoJobCsat();
    await jobs.marcar(id, { estado: 'enviando' });
    // Simula novo JobsStore lendo o arquivo (o job em memória não é seriado com estado antigo)
    const raw = JSON.parse(await readFile(join(dir, '.jobs.json'), 'utf8')) as Array<
      Record<string, unknown>
    >;
    raw[0].estado = 'enviando';
    await (await import('node:fs/promises')).writeFile(
      join(dir, '.jobs.json'),
      JSON.stringify(raw),
    );

    const novo = new JobsStore(dir, () => agora);
    await novo.carregar();
    expect(novo.buscar(id)).toMatchObject({
      estado: 'falha',
      motivoCancelamento: 'estado_incerto_apos_reinicio',
    });

    const enfileirar = vi.fn().mockResolvedValue({ ticket: { id: 't-1' } });
    const agendador = new Agendador({
      jobs: novo,
      fila: { enfileirar } as never,
      rechecar: (job) => csat.rechecar(job),
      antesDeEnviar: (job) => csat.antesDeEnviar(job),
      agora: () => agora,
    });
    await agendador.tick();
    expect(enfileirar).not.toHaveBeenCalled();
  });
});
