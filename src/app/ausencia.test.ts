import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RecusaEnvio } from '../humano/fila-core.js';
import { Agendador } from './agendador.js';
import { Ausencia } from './ausencia.js';
import { JobsStore } from './jobs.js';

// Aceite da Feature 3 (spec L6): relógio injetado, fila falsa, sem número real.
// Fora do horário: seg 21h30 Brasília (2026-12-15T00:30Z). Dentro: seg 11h (2026-12-14T14:00Z).

const FORA = Date.parse('2026-12-15T00:30:00Z');
const DENTRO = Date.parse('2026-12-14T14:00:00Z');
const JID = '5511999999999@s.whatsapp.net';
const SLUG = 'dm-5511999999999';

describe('Ausencia (mensagem de ausência/boas-vindas)', () => {
  let dir: string;
  let agora: number;
  let jobs: JobsStore;
  let ausencia: Ausencia;
  let enfileirar: ReturnType<typeof vi.fn>;
  let recusar: boolean;
  let agendador: Agendador;

  async function escreverExpediente(extra: Record<string, unknown> = {}): Promise<void> {
    await writeFile(
      join(dir, 'expediente.json'),
      JSON.stringify({
        ativo: true,
        timezone: 'America/Sao_Paulo',
        dias: {
          seg: ['08:00', '18:00'],
          ter: ['08:00', '18:00'],
          qua: ['08:00', '18:00'],
          qui: ['08:00', '18:00'],
          sex: ['08:00', '18:00'],
        },
        recado_dentro: 'Oi! Já estamos vendo sua mensagem.',
        recado_fora: 'Fora do horário: voltamos às 8h.',
        avisoAtivo: true,
        ...extra,
      }),
      'utf8',
    );
  }

  async function escreverTriagem(autonomo: boolean): Promise<void> {
    await writeFile(
      join(dir, '.triage.json'),
      JSON.stringify(autonomo ? { autonomo: { [SLUG]: true } } : {}),
      'utf8',
    );
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-ausencia-'));
    agora = FORA;
    recusar = false;
    jobs = new JobsStore(dir, () => agora);
    await jobs.carregar();
    ausencia = new Ausencia({ dataDir: dir, jobs, agora: () => agora });
    enfileirar = vi.fn(async () => {
      if (recusar) throw new RecusaEnvio('anti-flood: ritmo do chat');
      return { ticket: { id: 't-1' } } as never;
    });
    agendador = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: (job) => ausencia.rechecar(job),
      aoFalhar: (job) => ausencia.aoFalhar(job),
      agora: () => agora,
    });
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('fora do horário + autônomo: envia 1 ausência pela fila; repetir na janela não repete', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar('agendada')).toHaveLength(1);
    expect(jobs.listar()[0]?.texto).toContain('Fora do horário');

    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(1);
    expect(enfileirar.mock.calls[0]?.[0]).toMatchObject({
      origem: 'autocenter',
      regimeAntiFlood: 'automacao',
      urgencia: 'agora',
      umBalao: true,
      texto: 'Fora do horário: voltamos às 8h.',
    });
    expect(jobs.listar('enviada')).toHaveLength(1);

    agora += 10 * 60_000;
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar()).toHaveLength(1);
  });

  it('rajada do cliente não cancela o próprio aviso: só resposta da equipe cancela', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    agora += 2_000;
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(1);
    expect(jobs.listar('enviada')).toHaveLength(1);
    expect(jobs.listar('cancelada')).toEqual([]);
  });

  it('mensagem da equipe em grupo não dispara ausência e consome a janela', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await writeFile(join(dir, '.team.json'), JSON.stringify(['5511000000009']), 'utf8');
    const GRUPO = '120363000000000001@g.us';
    await ausencia.aoMensagemRecebida({
      slug: 'grupo-equipe',
      jid: GRUPO,
      sender: '5511000000009@s.whatsapp.net',
    });
    expect(jobs.listar()).toEqual([]);
    await ausencia.aoMensagemRecebida({ slug: 'grupo-equipe', jid: GRUPO });
    expect(jobs.listar()).toEqual([]);
  });

  it('dispensar durante a recheque do tick impede o envio (job dispensado nunca sai)', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    const job = jobs.listar('agendada')[0] as NonNullable<ReturnType<JobsStore['listar']>[number]>;
    let liberarRecheque!: () => void;
    const agendadorLento = new Agendador({
      jobs,
      fila: { enfileirar } as never,
      rechecar: () =>
        new Promise<string | null>((resolve) => {
          liberarRecheque = () => resolve(null);
        }),
      agora: () => agora,
    });
    const tick = agendadorLento.tick();
    await new Promise((r) => setTimeout(r, 10));
    await jobs.dispensar(job.id);
    liberarRecheque();
    await tick;
    expect(enfileirar).not.toHaveBeenCalled();
    expect(jobs.buscar(job.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelamento: 'dispensado',
    });
  });

  it('desligado por padrão (sem avisoAtivo): nada é criado, nem fora do horário', async () => {
    await escreverExpediente({ avisoAtivo: undefined });
    // undefined some do JSON: config sem o campo = desligado
    await escreverTriagem(true);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar()).toEqual([]);
  });

  it('dentro do horário sem avisoBoasVindas: nada; com, boas-vindas 1x no dia', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    agora = DENTRO;
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar()).toEqual([]);

    await escreverExpediente({ avisoBoasVindas: true });
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar('agendada')).toHaveLength(1);
    expect(jobs.listar()[0]?.texto).toContain('Já estamos vendo');
  });

  it('equipe respondeu na janela: consome a janela e nada é enviado depois', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await ausencia.aoMensagemDaEquipe(SLUG);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar()).toEqual([]);
    await agendador.tick();
    expect(enfileirar).not.toHaveBeenCalled();
  });

  it('modo confirmar: job fica aguardando aprovação e nada sai até aprovar', async () => {
    await escreverExpediente();
    await escreverTriagem(false);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    const pendentes = jobs.listar('aguardando_aprovacao');
    expect(pendentes).toHaveLength(1);

    await agendador.tick();
    expect(enfileirar).not.toHaveBeenCalled();

    await jobs.aprovar(pendentes[0]?.id as string);
    await agendador.tick();
    expect(enfileirar).toHaveBeenCalledTimes(1);
    expect(jobs.listar('enviada')).toHaveLength(1);
  });

  it('aprovação depois que a equipe respondeu: o agendador cancela (equipe_respondeu)', async () => {
    await escreverExpediente();
    await escreverTriagem(false);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    const job = jobs.listar('aguardando_aprovacao')[0] as NonNullable<
      ReturnType<JobsStore['listar']>[number]
    >;

    agora += 5 * 60_000;
    await ausencia.aoMensagemDaEquipe(SLUG);
    await jobs.aprovar(job.id);
    await agendador.tick();
    expect(enfileirar).not.toHaveBeenCalled();
    expect(jobs.buscar(job.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelamento: 'equipe_respondeu',
    });
  });

  it('aprovação depois que a janela virou (outro dia/dentro do horário) cancela na recheque', async () => {
    await escreverExpediente();
    await escreverTriagem(false);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    const job = jobs.listar('aguardando_aprovacao')[0] as NonNullable<
      ReturnType<JobsStore['listar']>[number]
    >;
    agora = Date.parse('2026-12-15T14:00:00Z'); // terça 11h em Brasília: dentro, outra janela
    await jobs.aprovar(job.id);
    await agendador.tick();
    expect(enfileirar).not.toHaveBeenCalled();
    expect(jobs.buscar(job.id)).toMatchObject({
      estado: 'cancelada',
      motivoCancelamento: 'janela_expirou',
    });
  });

  it('recusa do anti-flood reagenda; esgotadas as tentativas a janela volta a aceitar novo aviso', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    recusar = true;
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });

    await agendador.tick(); // recusa 1 → reagenda +1h
    expect(jobs.listar('agendada')).toHaveLength(1);
    agora += 61 * 60_000;
    await agendador.tick(); // recusa 2
    agora += 61 * 60_000;
    await agendador.tick(); // recusa 3 → falha + janela liberada
    expect(jobs.listar('falha')).toHaveLength(1);

    recusar = false;
    agora += 60_000;
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar('agendada')).toHaveLength(1);
    await agendador.tick();
    expect(jobs.listar('enviada')).toHaveLength(1);
  });

  it('registrarInbound guarda o último inbound para a recheque dos follow-ups', async () => {
    await ausencia.registrarInbound(SLUG);
    expect(await ausencia.ultimoInboundEm(SLUG)).toBe(new Date(FORA).toISOString());
    agora += 5 * 60_000;
    await ausencia.registrarInbound(SLUG);
    expect(await ausencia.ultimoInboundEm(SLUG)).toBe(new Date(agora).toISOString());
    expect(await ausencia.ultimoInboundEm('dm-outro')).toBeNull();
  });

  it('estado persiste em .ausencia-estado.json (janela consumida sobrevive ao restart)', async () => {
    await escreverExpediente();
    await escreverTriagem(true);
    await ausencia.aoMensagemRecebida({ slug: SLUG, jid: JID });
    const bruto = JSON.parse(await readFile(join(dir, '.ausencia-estado.json'), 'utf8')) as Record<
      string,
      { porJanela: Record<string, unknown> }
    >;
    const janelas = Object.keys(bruto[SLUG]?.porJanela ?? {});
    expect(janelas).toHaveLength(1);
    expect(janelas[0]).toMatch(/^fora:/);

    const ausencia2 = new Ausencia({ dataDir: dir, jobs, agora: () => agora });
    agora += 60_000;
    await ausencia2.aoMensagemRecebida({ slug: SLUG, jid: JID });
    expect(jobs.listar()).toHaveLength(1);
  });
});

describe('JobsStore', () => {
  let dir: string;
  let agora: number;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-jobs-'));
    agora = Date.parse('2026-12-14T14:00:00Z');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('cria, aprova, dispense e persiste; recusa conta tentativas até virar falha', async () => {
    const a = new JobsStore(dir, () => agora);
    await a.carregar();
    const j1 = await a.criar({
      tipo: 'ausencia',
      chave: 'dm-1',
      slug: 'dm-1',
      jid: '5511@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
    });
    expect(j1.estado).toBe('aguardando_aprovacao');
    expect((await a.aprovar(j1.id))?.estado).toBe('agendada');
    expect(await a.aprovar(j1.id)).toBeNull();

    const b = new JobsStore(dir, () => agora);
    await b.carregar();
    expect(b.buscar(j1.id)?.estado).toBe('agendada');

    expect((await b.dispensar(j1.id))?.motivoCancelamento).toBe('dispensado');

    const j2 = await b.criar({
      tipo: 'csat',
      chave: 'dm-2',
      slug: 'dm-2',
      jid: '5512@s.whatsapp.net',
      texto: 'avalie',
      executarEm: new Date(agora).toISOString(),
      estado: 'agendada',
    });
    await b.marcar(j2.id, { estado: 'enviando' });
    await b.registrarRecusa(j2.id);
    expect(b.buscar(j2.id)).toMatchObject({ estado: 'agendada', tentativas: 1 });
    await b.marcar(j2.id, { estado: 'enviando' });
    await b.registrarRecusa(j2.id);
    await b.marcar(j2.id, { estado: 'enviando' });
    const fim = await b.registrarRecusa(j2.id);
    expect(fim).toMatchObject({ estado: 'falha', tentativas: 3 });
  });

  it('transicionar só aplica a partir dos estados esperados (CAS)', async () => {
    const a = new JobsStore(dir, () => agora);
    await a.carregar();
    const j = await a.criar({
      tipo: 'ausencia',
      chave: 'c1',
      slug: 'c1',
      jid: '5511@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
      estado: 'agendada',
    });
    await a.dispensar(j.id);
    expect(await a.transicionar(j.id, ['agendada'], { estado: 'enviando' })).toBeNull();
    expect(a.buscar(j.id)?.estado).toBe('cancelada');
    // E a recusa não ressuscita job já decidido.
    expect((await a.registrarRecusa(j.id))?.estado).toBe('cancelada');
  });

  it('carregar marca enviando órfão (crash pós-marcar) como falha terminal (não reenvia)', async () => {
    const a = new JobsStore(dir, () => agora);
    await a.carregar();
    const j = await a.criar({
      tipo: 'ausencia',
      chave: 'c1',
      slug: 'c1',
      jid: '5511@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
      estado: 'agendada',
    });
    await a.marcar(j.id, { estado: 'enviando' });
    const aoFalhar = vi.fn(async () => {});
    const b = new JobsStore(dir, () => agora, { aoFalhar });
    await b.carregar();
    expect(b.buscar(j.id)?.estado).toBe('falha');
    expect(b.buscar(j.id)?.motivoCancelamento).toBe('estado_incerto_apos_reinicio');
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(aoFalhar.mock.calls[0]?.[0]).toMatchObject({
      id: j.id,
      tipo: 'ausencia',
      slug: 'c1',
      estado: 'falha',
      motivoCancelamento: 'estado_incerto_apos_reinicio',
    });
  });

  it('carregar chama aoFalhar só para jobs enviando órfãos e não derruba o boot se o callback lançar', async () => {
    const a = new JobsStore(dir, () => agora);
    await a.carregar();
    const orfao = await a.criar({
      tipo: 'ausencia',
      chave: 'c1',
      slug: 'c1',
      jid: '5511@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
      estado: 'enviando',
    });
    const saudavel = await a.criar({
      tipo: 'ausencia',
      chave: 'c2',
      slug: 'c2',
      jid: '5512@s.whatsapp.net',
      texto: 'oi',
      executarEm: new Date(agora).toISOString(),
      estado: 'agendada',
    });
    const aoFalhar = vi.fn(async () => {
      throw new Error('falha no callback');
    });
    const b = new JobsStore(dir, () => agora, { aoFalhar });
    await expect(b.carregar()).resolves.toBeUndefined();
    expect(aoFalhar).toHaveBeenCalledTimes(1);
    expect(aoFalhar.mock.calls[0]?.[0]).toMatchObject({ id: orfao.id, slug: 'c1' });
    expect(b.buscar(orfao.id)?.estado).toBe('falha');
    expect(b.buscar(saudavel.id)?.estado).toBe('agendada');
  });
});
