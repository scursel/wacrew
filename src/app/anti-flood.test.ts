import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AntiFlood } from './anti-flood';

const GRUPO = '120363000000000000@g.us';
const HORA = 60 * 60_000;

describe('AntiFlood: expiração do bloqueio', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-anti-flood-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  const criar = () =>
    new AntiFlood({ dataDir: dir, selfJid: () => null, sendText: async () => {} });

  const salvar = (desde: number) =>
    writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({
        envios: [],
        recusas: {},
        bloqueios: { [GRUPO]: { desde, slug: 'cliente' } },
      }),
    );

  it('protege envios internos concorrentes e devolve a reserva em falha', async () => {
    let liberar!: () => void;
    const espera = new Promise<void>((resolve) => {
      liberar = resolve;
    });
    const sendText = vi.fn(async () => {
      await espera;
      throw new Error('falhou');
    });
    const a = new AntiFlood({ dataDir: dir, selfJid: () => null, sendText });
    const primeira = a.enviarProtegido(GRUPO, 'um');
    await expect(a.enviarProtegido(GRUPO, 'dois')).rejects.toThrow('anti-flood');
    expect(sendText).toHaveBeenCalledTimes(1);
    liberar();
    await expect(primeira).rejects.toThrow('falhou');
    expect(a.verificar({ jid: GRUPO, regime: 'automacao' }).ok).toBe(true);
    await a.flush();
  });

  it('revalida ticket do painel com o regime persistido', async () => {
    await salvar(Date.now() - HORA);
    const a = criar();
    a.revalidarTicket({
      id: 'ticket',
      jid: GRUPO,
      slug: 'cliente',
      texto: 'oi',
      opts: { regimeAntiFlood: 'painel', typos: false, umBalao: false, urgencia: 'agora' },
    });
    await a.flush();
  });

  it('bloqueio mais velho que o prazo cai sozinho', async () => {
    await salvar(Date.now() - 13 * HORA);
    const a = criar();
    expect(a.bloqueados()).toHaveLength(0);
    expect(a.verificar({ jid: GRUPO, regime: 'automacao' }).ok).toBe(true);
    await a.flush();
  });

  it('bloqueio recente continua até o operador liberar', async () => {
    await salvar(Date.now() - HORA);
    const a = criar();
    const d = a.verificar({ jid: GRUPO, regime: 'automacao' });
    expect(!d.ok && d.regra).toBe('bloqueado');
    await a.flush();
  });

  it('retoma automaticamente um bloqueio anterior quando chega uma mensagem nova e há vaga', async () => {
    const agora = Date.now();
    await writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({
        envios: [{ jid: GRUPO, em: agora - 5_000, regime: 'automacao', citou: false }],
        bloqueios: { [GRUPO]: { desde: agora - 10 * 60_000 } },
      }),
    );
    const a = criar();
    a.observar({ id: 'nova', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora) });
    const pedido = { jid: GRUPO, regime: 'automacao', citar: 'nova' } as const;
    const pausa = a.verificar(pedido);
    expect(!pausa.ok && pausa.regra).toBe('intervalo');
    expect(a.bloqueados()).toHaveLength(1);
    await a.flush();

    await salvar(agora - 10 * 60_000);
    const pronta = criar();
    pronta.observar({ id: 'nova', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora) });
    expect(pronta.verificar(pedido).ok).toBe(true);
    expect(pronta.bloqueados()).toHaveLength(0);
    await pronta.flush();
  });

  it('recusas antigas sem classificação não viram tentativas de citar histórico', async () => {
    const agora = Date.now();
    await writeFile(
      join(dir, '.anti-flood-estado.json'),
      JSON.stringify({ recusas: { [GRUPO]: [agora - 2000, agora - 1000] } }),
    );
    const a = criar();
    a.observar({ id: 'antiga', groupJid: GRUPO, fromMe: false, timestamp: new Date(agora - HORA) });
    const d = a.verificar({ jid: GRUPO, regime: 'automacao', citar: 'antiga' });
    expect(!d.ok && d.regra).toBe('citacao_antiga');
    expect(a.bloqueados()).toHaveLength(0);
    await a.flush();
  });

  it('expira_h 0 deixa o bloqueio só com o operador', async () => {
    await salvar(Date.now() - 48 * HORA);
    await writeFile(join(dir, 'anti-flood.json'), JSON.stringify({ bloqueio: { expira_h: 0 } }));
    const a = criar();
    expect(a.bloqueados()).toHaveLength(1);
    await a.flush();
  });
});
