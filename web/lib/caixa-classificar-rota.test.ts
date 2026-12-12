import { beforeEach, describe, expect, it, vi } from 'vitest';

// O POST é o caminho explícito de escrita da sugestão da IA: ele só dispara a
// classificação (montada no servidor); o GET da fila não chama nada disto.
vi.mock('@/lib/caixa-dados', () => ({
  classificarEsperandoDoDono: vi.fn(async () => {}),
  classificarEsperandoDaEquipe: vi.fn(async () => {}),
}));
vi.mock('@/lib/equipe/acesso', () => ({
  atendenteDoPedido: vi.fn(),
  respostaDeErro: (e: unknown) => Response.json({ error: String(e) }, { status: 500 }),
}));
vi.mock('@/lib/equipe/pagina', () => ({ paginaDoAtendente: vi.fn() }));

import { POST as postDono } from '../app/api/caixa/classificar/route';
import { POST as postEquipe } from '../app/api/atendimento/classificar/route';
import { classificarEsperandoDaEquipe, classificarEsperandoDoDono } from '@/lib/caixa-dados';
import { atendenteDoPedido } from '@/lib/equipe/acesso';
import { paginaDoAtendente } from '@/lib/equipe/pagina';

describe('POST /api/caixa/classificar (dono)', () => {
  beforeEach(() => vi.clearAllMocks());

  it('dispara a classificação da espera e responde 202', async () => {
    const res = await postDono();
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({ ok: true });
    expect(classificarEsperandoDoDono).toHaveBeenCalledTimes(1);
    expect(classificarEsperandoDaEquipe).not.toHaveBeenCalled();
  });
});

describe('POST /api/atendimento/classificar (equipe)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({} as never);
  });

  it('dispara só sobre os chats liberados de quem pede', async () => {
    const chats = new Set(['grupo-a']);
    const canonicoDe = (s: string) => s;
    vi.mocked(paginaDoAtendente).mockResolvedValue({ a: { chats, usuario: { login: 'ana' } }, canonicoDe } as never);

    const res = await postEquipe();
    expect(res.status).toBe(202);
    expect(classificarEsperandoDaEquipe).toHaveBeenCalledWith(chats, canonicoDe);
    expect(classificarEsperandoDoDono).not.toHaveBeenCalled();
  });

  it('sem página de atendente, recusa sem disparar nada', async () => {
    vi.mocked(paginaDoAtendente).mockResolvedValue(null);

    const res = await postEquipe();
    expect(res.status).toBe(401);
    expect(classificarEsperandoDaEquipe).not.toHaveBeenCalled();
  });
});
