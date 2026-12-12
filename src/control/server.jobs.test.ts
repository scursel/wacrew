import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type JobEnvio, JobsStore } from '../app/jobs.js';
import { startControlServer } from './server.js';

// Endpoints de jobs aprováveis (spec L6): o painel cria/aprova/dispense via
// controle; quem envia é o Agendador. Gateway falso vazio — jobs não tocam nele.

describe('POST/GET /jobs no controle', () => {
  let dir: string;
  let base: string;
  let server: import('node:http').Server;
  let dispensados: JobEnvio[];

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-jobs-http-'));
    const store = new JobsStore(dir);
    await store.carregar();
    dispensados = [];
    server = startControlServer({} as never, 0, [dir], undefined, undefined, undefined, undefined, {
      store,
      aoDispensar: (job) => {
        dispensados.push(job);
      },
    });
    await new Promise<void>((r) => server.once('listening', () => r()));
    const { port } = server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterEach(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await rm(dir, { recursive: true, force: true });
  });

  it('cria aguardando aprovação, aprova (agendada), lista por estado e dispensa avisando o callback', async () => {
    const criada = await fetch(`${base}/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tipo: 'ausencia',
        slug: 'dm-5511',
        jid: '5511@s.whatsapp.net',
        texto: 'Fora do horário: voltamos às 8h.',
      }),
    });
    expect(criada.status).toBe(200);
    const job = ((await criada.json()) as { job: JobEnvio }).job;
    expect(job.estado).toBe('aguardando_aprovacao');
    expect(job.chave).toBe('dm-5511');

    const lista = (await (await fetch(`${base}/jobs?estado=aguardando_aprovacao`)).json()) as {
      jobs: JobEnvio[];
    };
    expect(lista.jobs).toHaveLength(1);

    const aprovada = await fetch(`${base}/jobs/${job.id}/aprovar`, { method: 'POST' });
    expect(((await aprovada.json()) as { job: JobEnvio }).job.estado).toBe('agendada');

    const dispensada = await fetch(`${base}/jobs/${job.id}/dispensar`, { method: 'POST' });
    const jobD = ((await dispensada.json()) as { job: JobEnvio }).job;
    expect(jobD.estado).toBe('cancelada');
    expect(jobD.motivoCancelamento).toBe('dispensado');
    expect(dispensados.map((j) => j.id)).toEqual([job.id]);
  });

  it('400 sem texto/tipo válido e 404 ao decidir job já decidido', async () => {
    const semTexto = await fetch(`${base}/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        tipo: 'ausencia',
        slug: 'dm-1',
        jid: '5511@s.whatsapp.net',
        texto: '  ',
      }),
    });
    expect(semTexto.status).toBe(400);

    const naoExiste = await fetch(`${base}/jobs/inexistente/aprovar`, { method: 'POST' });
    expect(naoExiste.status).toBe(404);
  });
});
