import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./triage', () => ({
  readTriage: vi.fn(async () => ({ etiquetas: {} })),
  setAlert: vi.fn(async () => {}),
  setAutonomo: vi.fn(async () => {}),
  setCopilot: vi.fn(async () => {}),
  setEtiquetas: vi.fn(async () => {}),
  setLastSeen: vi.fn(async () => {}),
  setLastSeenVarios: vi.fn(async () => {}),
  setLatenciaMaxima: vi.fn(async () => {}),
  setMarkedUnread: vi.fn(async () => {}),
  setMuted: vi.fn(async () => {}),
  setNote: vi.fn(async () => {}),
  setSinalIgnorado: vi.fn(async () => {}),
  setSnooze: vi.fn(async () => {}),
  setStatus: vi.fn(async () => {}),
  setTypos: vi.fn(async () => {}),
}));
vi.mock('./dm-conversa', () => ({ resolverIrmaosDmDireto: vi.fn(async (s: string) => ({ irmaos: [s], canonico: s })) }));
vi.mock('./equipe/resolver', () => ({ resolverConversa: vi.fn(async () => {}) }));
vi.mock('./equipe/quem', () => ({ quemNoPainel: vi.fn(), canonicoGlobal: vi.fn() }));
vi.mock('./equipe/atribuicoes', () => ({ DONO: '@dono', registrar: vi.fn(async () => ({})) }));

import { POST } from '../app/api/triage/route';
import { registrar } from './equipe/atribuicoes';
import { resolverConversa } from './equipe/resolver';
import { canonicoGlobal, quemNoPainel } from './equipe/quem';
import { resolverIrmaosDmDireto } from './dm-conversa';
import { readTriage, setLastSeenVarios, setStatus } from './triage';

const pedido = (body: unknown) => new Request('http://localhost/api/triage', { method: 'POST', body: JSON.stringify(body) });
const ISO = '2026-11-25T12:00:00.000Z';

describe('rota /api/triage: quem resolve/reabre assina o histórico (item 6)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(readTriage).mockResolvedValue({ etiquetas: {}, resolved: {}, status: {} } as never);
    vi.mocked(canonicoGlobal).mockResolvedValue((s: string) => s);
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'scursel' } as never);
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
    // Nunca resolvida: pendente não é reabertura, nada de evento na atribuição.
    expect(registrar).not.toHaveBeenCalled();
  });

  it('status pendente/aberta/null numa conversa resolvida registra reabrir (limpa resolvidoEm)', async () => {
    for (const value of ['pendente', 'aberta', null] as const) {
      vi.clearAllMocks();
      vi.mocked(readTriage).mockResolvedValue({ etiquetas: {}, resolved: { 'grupo-x': ISO }, status: { 'grupo-x': 'resolvida' } } as never);
      vi.mocked(canonicoGlobal).mockResolvedValue((s: string) => s);
      vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'scursel' } as never);
      const res = await POST(pedido({ action: 'status', slug: 'grupo-x', value }));
      expect(res.status).toBe(200);
      expect(setStatus).toHaveBeenCalledWith('grupo-x', value);
      expect(registrar).toHaveBeenCalledWith('grupo-x', { tipo: 'reabrir', por: '@dono' });
    }
  });

  it('status reabrindo com só o status resolvida gravado (sem corte) também registra', async () => {
    vi.mocked(readTriage).mockResolvedValue({ etiquetas: {}, resolved: {}, status: { 'grupo-x': 'resolvida' } } as never);
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'atendente', login: 'ana-admin' } as never);
    const res = await POST(pedido({ action: 'status', slug: 'grupo-x', value: 'aberta' }));
    expect(res.status).toBe(200);
    expect(registrar).toHaveBeenCalledWith('grupo-x', { tipo: 'reabrir', por: 'ana-admin' });
  });

  it('marcar resolvida pelo status não registra reabrir', async () => {
    vi.mocked(readTriage).mockResolvedValue({ etiquetas: {}, resolved: { 'grupo-x': ISO }, status: { 'grupo-x': 'resolvida' } } as never);
    const res = await POST(pedido({ action: 'status', slug: 'grupo-x', value: 'resolvida' }));
    expect(res.status).toBe(200);
    expect(setStatus).toHaveBeenCalledWith('grupo-x', 'resolvida');
    expect(registrar).not.toHaveBeenCalled();
  });
});

describe('rota /api/triage: lastSeen do dono vale para todos os irmãos da DM', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(canonicoGlobal).mockResolvedValue((s: string) => s);
    vi.mocked(quemNoPainel).mockResolvedValue({ papel: 'dono', login: 'scursel' } as never);
  });

  it('lastSeen do dono grava hora do servidor em todos os irmãos da DM numa única escrita e devolve chaves com todos eles', async () => {
    vi.mocked(resolverIrmaosDmDireto).mockResolvedValueOnce({ irmaos: ['dm-tel', 'dm-lid'], canonico: 'dm-tel' });
    const relogioFalsoCliente = '2099-01-01T00:00:00.000Z';
    const res = await POST(pedido({ action: 'lastSeen', slug: 'dm-tel', value: relogioFalsoCliente }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.chaves).toEqual(['dm-tel', 'dm-lid']);
    expect(body.vistoEm).not.toBe(relogioFalsoCliente);
    expect(typeof body.confirmadoEmMs).toBe('number');
    expect(setLastSeenVarios).toHaveBeenCalledWith(['dm-tel', 'dm-lid'], body.vistoEm);
  });
});
