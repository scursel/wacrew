import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let chamadas = 0;
let atraso = 40;

vi.mock('./dashboard-atual', () => ({
  montarDashboardAtual: async () => {
    chamadas++;
    await new Promise((r) => setTimeout(r, atraso));
    return { geradoEm: '2026-01-01T00:00:00.000Z', linhas: [], totais: { clientes: 0 } };
  },
}));
vi.mock('./caixa-de-entrada', () => ({
  caixaDeEntrada: async () => ({ agora_brt: '', modo: 'todos', desde: null, total: 0, itens: [], encerrados: 0, antigos: [] }),
}));
vi.mock('./data', () => ({ listGroups: async () => [] }));
vi.mock('./triage', () => ({
  readTriage: async () => ({
    resolved: {}, status: {}, snoozedUntil: {}, markedUnread: {}, muted: {}, notes: {}, lastSeen: {},
    copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {}, etiquetasPadrao: [],
    latenciaMaxima: {}, sinaisIgnorados: {},
  }),
}));
vi.mock('./equipe/quem', () => ({
  canonicoGlobal: async () => (s: string) => s,
  quemNoPainel: async () => null,
}));
vi.mock('./caixa-dados', () => ({
  contextoAtribuicao: async () => ({ atribuicoes: {}, departamentos: [], nomeDono: 'Dono', nomeDe: new Map() }),
}));

let tmp: string;

async function carregar() {
  vi.resetModules();
  return import('./escritorio-estado');
}

describe('carregarEstadoEscritorio concorrente', () => {
  beforeEach(async () => {
    chamadas = 0;
    tmp = await mkdtemp(join(tmpdir(), 'wac-esc-force-'));
    await mkdir(tmp, { recursive: true });
    process.env.WAC_DATA_DIR = tmp;
  });
  afterEach(async () => {
    delete process.env.WAC_DATA_DIR;
    await rm(tmp, { recursive: true, force: true });
  });

  it('duas chamadas forceFresh concorrentes compartilham uma única recarga', async () => {
    const mod = await carregar();
    const [a, b] = await Promise.all([
      mod.carregarEstadoEscritorio(true),
      mod.carregarEstadoEscritorio(true),
    ]);
    expect(a.updatedAt).toBe(b.updatedAt);
    expect(chamadas).toBe(1);
  });

  it('carrega links.json e presenças reais no payload', async () => {
    await writeFile(join(tmp, 'links.json'), JSON.stringify({ 'grupo-a': { repoPath: '/x/repo-a' } }));
    await writeFile(
      join(tmp, '.presence.json'),
      JSON.stringify({ version: 1, updatedAt: '', presences: { 'grupo-a': { chatJid: '1@g.us', participant: '5511@s.whatsapp.net', state: 'available', lastSeen: 10, updatedAt: Date.now() } } }),
    );
    const mod = await carregar();
    const estado = await mod.carregarEstadoEscritorio(true);
    expect(estado.presencas['grupo-a']).toMatchObject({ status: 'online', participante: '5511' });
  });
});
