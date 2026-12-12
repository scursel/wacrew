import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./respostas-prontas', () => ({
  adicionarRespostas: vi.fn(async () => []),
  deleteRespostaPronta: vi.fn(async () => []),
  readRespostasProntas: vi.fn(async () => []),
  upsertRespostaPronta: vi.fn(async () => []),
}));
vi.mock('./equipe/departamentos', () => ({
  lerDepartamentos: vi.fn(async () => [{ id: 'dep-vendas', nome: 'Vendas' }]),
}));
vi.mock('./triage', () => ({ setEtiquetasPadrao: vi.fn(async () => []) }));

import { POST } from '../app/api/respostas-prontas/route';
import { lerDepartamentos } from './equipe/departamentos';
import { upsertRespostaPronta } from './respostas-prontas';

const pedido = (body: unknown) =>
  new Request('http://localhost/api/respostas-prontas', { method: 'POST', body: JSON.stringify(body) });

describe('POST /api/respostas-prontas: departamento validado e aviso da semeadura', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(lerDepartamentos).mockResolvedValue([{ id: 'dep-vendas', nome: 'Vendas' }] as never);
  });

  it('departamentoId inexistente é 400 e nada é gravado', async () => {
    const res = await POST(pedido({ atalho: 'x', titulo: 'X', texto: 'oi', departamentoId: 'nao-existe' }));
    expect(res.status).toBe(400);
    expect(upsertRespostaPronta).not.toHaveBeenCalled();
  });

  it('departamentoId válido passa', async () => {
    const res = await POST(pedido({ atalho: 'x', titulo: 'X', texto: 'oi', departamentoId: 'dep-vendas' }));
    expect(res.status).toBe(200);
    expect(upsertRespostaPronta).toHaveBeenCalled();
  });

  it('semear-pack devolve aviso para revisar os textos antes de usar', async () => {
    const res = await POST(pedido({ acao: 'semear-pack' }));
    expect(res.status).toBe(200);
    const corpo = (await res.json()) as { aviso?: string };
    expect(corpo.aviso).toMatch(/revise/i);
  });
});
