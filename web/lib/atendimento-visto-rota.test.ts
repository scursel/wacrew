import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/equipe/acesso', () => ({
  atendenteDoPedido: vi.fn(),
  exigirChat: vi.fn(),
  irmaosLiberados: vi.fn(),
  respostaDeErro: (e: unknown) => Response.json({ error: String(e) }, { status: 500 }),
}));
vi.mock('@/lib/equipe/visto', () => ({ marcarVisto: vi.fn(async () => {}) }));
vi.mock('@/lib/triage', () => ({ setLastSeenVarios: vi.fn(async () => {}) }));

import { POST } from '../app/api/atendimento/visto/route';
import { atendenteDoPedido, irmaosLiberados } from '@/lib/equipe/acesso';
import { marcarVisto } from '@/lib/equipe/visto';
import { setLastSeenVarios } from '@/lib/triage';

describe('POST /api/atendimento/visto', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(atendenteDoPedido).mockResolvedValue({ usuario: { login: 'ana' } } as never);
    vi.mocked(irmaosLiberados).mockResolvedValue(['dm-tel', 'dm-lid']);
  });

  it('grava visto pessoal e compartilhado (setLastSeenVarios) em todos os irmãos liberados e preserva contrato O2', async () => {
    const req = new Request('http://localhost/api/atendimento/visto', {
      method: 'POST',
      body: JSON.stringify({ slug: 'dm-tel' }),
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ ok: true, slug: 'dm-tel', chaves: ['dm-tel', 'dm-lid'] });
    expect(typeof body.vistoEm).toBe('string');
    expect(typeof body.confirmadoEmMs).toBe('number');
    expect(marcarVisto).toHaveBeenCalledWith('ana', 'dm-tel', body.vistoEm);
    expect(marcarVisto).toHaveBeenCalledWith('ana', 'dm-lid', body.vistoEm);
    expect(setLastSeenVarios).toHaveBeenCalledWith(['dm-tel', 'dm-lid'], body.vistoEm);
  });
});
