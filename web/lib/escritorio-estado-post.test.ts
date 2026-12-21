import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/equipe/quem', () => ({ quemNoPainel: vi.fn() }));

import { quemNoPainel } from '@/lib/equipe/quem';

const pedido = (body: unknown) =>
  new Request('http://localhost/api/escritorio/estado', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('POST /api/escritorio/estado', () => {
  let tmp: string;
  beforeEach(async () => {
    vi.resetModules();
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'dono' } as never);
    tmp = await mkdtemp(join(tmpdir(), 'wac-esc-estado-'));
    process.env.WAC_DATA_DIR = tmp;
  });
  afterEach(async () => {
    delete process.env.WAC_DATA_DIR;
    await rm(tmp, { recursive: true, force: true });
  });

  async function carregar() {
    const rota = await import('../app/api/escritorio/estado/route');
    const estado = await import('@/lib/escritorio-estado');
    return { POST: rota.POST, lerConfigAssentos: estado.lerConfigAssentos };
  }

  it('exige dono autenticado (401 sem login, 403 atendente)', async () => {
    const { POST } = await carregar();
    vi.mocked(quemNoPainel).mockResolvedValueOnce(null);
    const semLogin = await POST(pedido({ slug: 'grupo-a', acao: 'ocupar_mesa' }));
    expect(semLogin.status).toBe(401);

    vi.mocked(quemNoPainel).mockResolvedValueOnce({ papel: 'atendente', login: 'ana' } as never);
    const atendente = await POST(pedido({ slug: 'grupo-a', acao: 'ocupar_mesa' }));
    expect(atendente.status).toBe(403);
  });

  it('vincular contato persiste em contatosExtrasPorProjeto e remover apaga', async () => {
    const { POST, lerConfigAssentos } = await carregar();
    const vinc = await POST(
      pedido({
        slug: 'grupo-a',
        acao: 'vincular_contato',
        contato: { nome: 'Ana', papel: 'Cliente', dmSlug: 'dm-1' },
      }),
    );
    expect(vinc.status).toBe(200);
    expect((await vinc.json()).ok).toBe(true);
    let cfg = await lerConfigAssentos();
    expect(cfg.contatosExtrasPorProjeto?.['grupo-a']).toEqual([
      expect.objectContaining({ nome: 'Ana', papel: 'Cliente', dmSlug: 'dm-1' }),
    ]);

    const rem = await POST(
      pedido({ slug: 'grupo-a', acao: 'remover_contato', contato: { nome: 'Ana' } }),
    );
    expect(rem.status).toBe(200);
    cfg = await lerConfigAssentos();
    expect(cfg.contatosExtrasPorProjeto?.['grupo-a']).toBeUndefined();
  });

  it('remover contato inexistente devolve 404 e não mexe no arquivo', async () => {
    const { POST, lerConfigAssentos } = await carregar();
    const res = await POST(
      pedido({ slug: 'grupo-a', acao: 'remover_contato', contato: { nome: 'Fantasma' } }),
    );
    expect(res.status).toBe(404);
    expect(await lerConfigAssentos()).toEqual({});
  });

  it('ocupar e liberar mesa atualizam fixados/ocultos', async () => {
    const { POST, lerConfigAssentos } = await carregar();
    const ocupar = await POST(pedido({ slug: 'grupo-a', acao: 'ocupar_mesa' }));
    expect(ocupar.status).toBe(200);
    let cfg = await lerConfigAssentos();
    expect(cfg.fixados).toEqual(['grupo-a']);
    expect(cfg.ocultos).toEqual([]);

    const liberar = await POST(pedido({ slug: 'grupo-a', acao: 'liberar_mesa' }));
    expect(liberar.status).toBe(200);
    cfg = await lerConfigAssentos();
    expect(cfg.fixados).toEqual([]);
    expect(cfg.ocultos).toEqual(['grupo-a']);
  });

  it('validação: slug ausente/ação inválida/contato sem nome devolvem 400', async () => {
    const { POST } = await carregar();
    for (const body of [
      { acao: 'ocupar_mesa' },
      { slug: 'g', acao: 'apagar_tudo' },
      { slug: 'g', acao: 'vincular_contato', contato: { nome: '  ' } },
    ]) {
      const res = await POST(pedido(body));
      expect(res.status).toBe(400);
    }
  });
});
