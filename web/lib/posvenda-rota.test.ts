import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { JobPainel } from '@/lib/jobs';

let jobs: JobPainel[] = [];
let contatos: Record<string, unknown> = {};
let criados = 0;
const criarJob = vi.fn(async (novo: { payload?: Record<string, unknown> }) => {
  criados++;
  const job = {
    id: `j${criados}`,
    tipo: 'posvenda',
    chave: 'dm-5511',
    slug: 'dm-5511',
    jid: 'g@g.us',
    texto: 'oi',
    executarEm: new Date().toISOString(),
    estado: 'aguardando_aprovacao',
    criadoEm: new Date().toISOString(),
    criadoPor: 'painel',
    tentativas: 0,
    payload: novo.payload,
  } as JobPainel;
  jobs.push(job);
  return job;
});

vi.mock('@/lib/contatos-crm', () => ({
  lerContatosCrm: vi.fn(async () => contatos),
  salvarContatoCrm: vi.fn(async () => {}),
}));
vi.mock('@/lib/expediente-web', () => ({
  lerExpedienteWeb: vi.fn(async () => ({ timezone: 'America/Sao_Paulo', dias: [], inicio: '08:00', fim: '18:00' })),
}));
vi.mock('@/lib/equipe/destino', () => ({
  destinoDaChave: vi.fn(async () => 'g@g.us'),
}));
vi.mock('@/lib/jobs', () => ({
  listarJobs: vi.fn(async () => jobs),
  criarJob: (novo: { payload?: Record<string, unknown> }) => criarJob(novo),
  aprovarJob: vi.fn(async () => jobs[0]),
  dispensarJob: vi.fn(async () => {}),
}));

beforeEach(() => {
  jobs = [];
  criados = 0;
  criarJob.mockClear();
  const em = new Date();
  const em7 = new Date(em.getTime() + 3 * 86_400_000);
  const iso = em7.toISOString().slice(0, 10);
  contatos = {
    'dm-5511': {
      id: 'dm-5511',
      nome: 'Maria',
      telefone: '5511',
      veiculos: [{ id: 'v1', marca: 'Honda', modelo: 'Civic', placaNormalizada: 'ABC1D23', proximo: { servico: 'revisão', data: iso } }],
    },
  };
});

function req(body: unknown): Request {
  return new Request('http://localhost/api/posvenda', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('POST /api/posvenda preparar', () => {
  it('execução dupla não duplica job', async () => {
    const { POST } = await import('@/app/api/posvenda/route');
    const a = await POST(req({ acao: 'preparar', contatoId: 'dm-5511', veiculoId: 'v1' }));
    expect(a.status).toBe(200);
    const b = await POST(req({ acao: 'preparar', contatoId: 'dm-5511', veiculoId: 'v1' }));
    expect(b.status).toBe(200);
    expect(criarJob).toHaveBeenCalledTimes(1);
    expect(jobs).toHaveLength(1);
  });

  it('GET lê o campo correto do payload (veiculoId)', async () => {
    const { GET } = await import('@/app/api/posvenda/route');
    const r = await GET();
    const data = (await r.json()) as { itens: { contatoId: string; veiculoId: string; jobPendenteId: string | null }[] };
    const item = data.itens.find((i) => i.contatoId === 'dm-5511');
    expect(item).toBeTruthy();
    jobs.push({
      id: 'j-old',
      tipo: 'posvenda',
      chave: 'dm-5511',
      slug: 'dm-5511',
      jid: 'g@g.us',
      texto: 'x',
      executarEm: new Date().toISOString(),
      estado: 'aguardando_aprovacao',
      criadoEm: new Date().toISOString(),
      criadoPor: 'painel',
      tentativas: 0,
      payload: { contatoId: 'dm-5511', veiculoId: item!.veiculoId },
    });
    const r2 = await GET();
    const data2 = (await r2.json()) as { itens: { contatoId: string; jobPendenteId: string | null }[] };
    expect(data2.itens.find((i) => i.contatoId === 'dm-5511')?.jobPendenteId).toBe('j-old');
  });
});
