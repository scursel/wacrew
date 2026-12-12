import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./triage', () => ({
  readTriage: vi.fn(async () => ({ etiquetas: {} })),
  setAlert: vi.fn(async () => {}),
  setAutonomo: vi.fn(async () => {}),
  setCopilot: vi.fn(async () => {}),
  setEtiquetas: vi.fn(async () => {}),
  setLastSeen: vi.fn(async () => {}),
  setLatenciaMaxima: vi.fn(async () => {}),
  setMarkedUnread: vi.fn(async () => {}),
  setMuted: vi.fn(async () => {}),
  setNote: vi.fn(async () => {}),
  setSinalIgnorado: vi.fn(async () => {}),
  setSnooze: vi.fn(async () => {}),
  setStatus: vi.fn(async () => {}),
  setTypos: vi.fn(async () => {}),
}));
vi.mock('./equipe/resolver', () => ({ resolverConversa: vi.fn(async () => {}) }));
vi.mock('./equipe/quem', () => ({ quemNoPainel: vi.fn() }));

import { POST } from '../app/api/triage/route';
import { resolverConversa } from './equipe/resolver';
import { quemNoPainel } from './equipe/quem';
import { setStatus } from './triage';

const pedido = (body: unknown) => new Request('http://localhost/api/triage', { method: 'POST', body: JSON.stringify(body) });
const ISO = '2026-11-25T12:00:00.000Z';

describe('rota /api/triage: quem resolve/reabre assina o histórico (item 6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('admin da equipe logado resolve como o próprio login, não como @dono', async () => {
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'atendente', login: 'ana-admin' } as never);
    const res = await POST(pedido({ action: 'resolved', slug: 'grupo-x', value: ISO }));
    expect(res.status).toBe(200);
    expect(resolverConversa).toHaveBeenCalledWith('grupo-x', ISO, 'ana-admin');
  });

  it('dono resolve como @dono, como sempre', async () => {
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'scursel' } as never);
    const res = await POST(pedido({ action: 'resolved', slug: 'grupo-x', value: ISO }));
    expect(res.status).toBe(200);
    expect(resolverConversa).toHaveBeenCalledWith('grupo-x', ISO, '@dono');
  });

  it('sem login resolvido (dev local aberto), vale @dono', async () => {
    vi.mocked(quemNoPainel).mockResolvedValue(null);
    const res = await POST(pedido({ action: 'resolved', slug: 'grupo-x', value: '' }));
    expect(res.status).toBe(200);
    expect(resolverConversa).toHaveBeenCalledWith('grupo-x', '', '@dono');
  });

  it('bulk resolver também assina com quem chamou', async () => {
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'atendente', login: 'ana-admin' } as never);
    const res = await POST(pedido({ action: 'bulk', value: { slugs: ['a', 'b'], op: 'resolver' } }));
    expect(res.status).toBe(200);
    expect(resolverConversa).toHaveBeenCalledTimes(2);
    expect(resolverConversa).toHaveBeenCalledWith('a', expect.any(String), 'ana-admin');
    expect(resolverConversa).toHaveBeenCalledWith('b', expect.any(String), 'ana-admin');
  });

  it('mudar só o status não passa pelo resolverConversa', async () => {
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'scursel' } as never);
    const res = await POST(pedido({ action: 'status', slug: 'grupo-x', value: 'pendente' }));
    expect(res.status).toBe(200);
    expect(setStatus).toHaveBeenCalledWith('grupo-x', 'pendente');
    expect(resolverConversa).not.toHaveBeenCalled();
  });
});
