import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SlaVigia } from './sla-vigia.js';

let raiz = '';
let dataDir = '';
let painelDir = '';
let agoraMs = 0;

const SEG08_BRT = Date.parse('2026-10-12T11:00:00.000Z'); // segunda 08:00 em Brasília

beforeEach(async () => {
  raiz = await mkdtemp(join(tmpdir(), 'wac-sla-'));
  dataDir = join(raiz, 'linha');
  painelDir = join(raiz, 'painel');
  await mkdir(join(dataDir, 'oficina'), { recursive: true });
  await mkdir(join(painelDir, '.equipe'), { recursive: true });

  // Expediente seg–sex 8h–18h (Brasília).
  await writeFile(
    join(dataDir, 'expediente.json'),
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
      recado_dentro: '',
      recado_fora: '',
    }),
  );
  // Cliente escreveu segunda 08:00 BRT e ninguém respondeu.
  await writeFile(
    join(dataDir, 'oficina', 'messages.jsonl'),
    [
      JSON.stringify({
        id: 'm1',
        group: 'Oficina Central',
        senderName: 'João',
        fromMe: false,
        timestamp: new Date(SEG08_BRT).toISOString(),
        text: 'Preciso trocar o pneu',
        type: 'text',
      }),
    ].join('\n') + '\n',
  );
  await writeFile(join(painelDir, '.triage.json'), '{}');
  await writeFile(
    join(painelDir, '.equipe', 'departamentos.json'),
    JSON.stringify([
      {
        id: 'oficina',
        nome: 'Oficina',
        descricao: '',
        membros: ['ana'],
        metaPrimeiraRespostaMin: 100,
      },
      { id: 'vendas', nome: 'Vendas', descricao: '', membros: ['bia'] },
    ]),
  );
  await writeFile(
    join(painelDir, '.equipe', 'atribuicoes.json'),
    JSON.stringify({ oficina: { departamento: 'oficina', responsavel: 'bia' } }),
  );
  agoraMs = SEG08_BRT;
});

afterEach(async () => {
  await rm(raiz, { recursive: true, force: true });
});

function vigia(): SlaVigia {
  return new SlaVigia({
    dataDir,
    triageFile: join(painelDir, '.triage.json'),
    donoLogin: 'dono',
    agora: () => agoraMs,
  });
}

async function notificacoes(): Promise<Array<Record<string, unknown>>> {
  try {
    const raw = await readFile(join(painelDir, '.equipe', 'notificacoes.jsonl'), 'utf8');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  } catch {
    return [];
  }
}

describe('SlaVigia', () => {
  it('alerta 1x em 80% para a responsável e 1x em 100% ao estourar', async () => {
    const v = vigia();
    agoraMs = SEG08_BRT + 79 * 60_000;
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 0 });

    agoraMs = SEG08_BRT + 80 * 60_000;
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 1 });
    // Segundo tick no mesmo ponto não repete.
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 0 });

    agoraMs = SEG08_BRT + 100 * 60_000;
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 1 });
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 0 });

    const notas = await notificacoes();
    expect(notas).toHaveLength(2);
    expect(notas[0]).toMatchObject({ para: 'bia', tipo: 'sla', slug: 'oficina' });
    expect(String(notas[0]?.texto)).toContain('80%');
    expect(String(notas[1]?.texto)).toContain('estourado');
  });

  it('conversa adiada não alerta mesmo estourada', async () => {
    await writeFile(
      join(painelDir, '.triage.json'),
      JSON.stringify({
        snoozedUntil: { oficina: new Date(SEG08_BRT + 300 * 60_000).toISOString() },
      }),
    );
    agoraMs = SEG08_BRT + 200 * 60_000;
    expect(await vigia().tickNow('manual')).toMatchObject({ alertas: 0 });
    expect(await notificacoes()).toEqual([]);
  });

  it('fora do expediente a espera não corre: 21h de domingo continua em 0%', async () => {
    // Mensagem domingo 21:00 BRT (2026-10-11 00:00Z+... domingo 2026-10-11) e tick logo depois.
    await writeFile(
      join(dataDir, 'oficina', 'messages.jsonl'),
      JSON.stringify({
        id: 'm1',
        group: 'Oficina Central',
        senderName: 'João',
        fromMe: false,
        timestamp: '2026-10-12T00:00:00.000Z', // domingo 21:00 BRT
        text: 'oi',
        type: 'text',
      }) + '\n',
    );
    agoraMs = Date.parse('2026-10-12T03:00:00.000Z'); // domingo 24:00/segunda 00:00 BRT
    expect(await vigia().tickNow('manual')).toMatchObject({ alertas: 0 });
    expect(await notificacoes()).toEqual([]);
  });

  it('na linha Oficina, mute/resolução da principal pelo slug puro não silencia a mesma slug', async () => {
    const v = new SlaVigia({
      dataDir,
      linhaId: 'oficina',
      triageFile: join(painelDir, '.triage.json'),
      donoLogin: 'dono',
      agora: () => agoraMs,
    });
    await writeFile(
      join(painelDir, '.equipe', 'atribuicoes.json'),
      JSON.stringify({ 'oficina--oficina': { departamento: 'oficina', responsavel: 'bia' } }),
    );
    agoraMs = SEG08_BRT + 100 * 60_000;
    // Mute/resolução da principal (chave pura) não vale para `oficina--oficina`.
    await writeFile(
      join(painelDir, '.triage.json'),
      JSON.stringify({
        muted: { oficina: true },
        snoozedUntil: { oficina: new Date(SEG08_BRT + 999 * 60_000).toISOString() },
        resolved: { oficina: new Date(SEG08_BRT + 999 * 60_000).toISOString() },
      }),
    );
    // Item 23: no primeiro tick em 100% só o nível mais alto é notificado.
    expect(await v.tickNow('manual')).toMatchObject({ alertas: 1 });
    expect(await notificacoes()).toHaveLength(1);

    // A chave completa da linha Oficina silencia.
    await writeFile(
      join(painelDir, '.triage.json'),
      JSON.stringify({ muted: { 'oficina--oficina': true } }),
    );
    agoraMs = SEG08_BRT + 100 * 60_000;
    const v2 = new SlaVigia({
      dataDir,
      linhaId: 'oficina',
      triageFile: join(painelDir, '.triage.json'),
      donoLogin: 'dono',
      agora: () => agoraMs,
    });
    expect(await v2.tickNow('manual')).toMatchObject({ alertas: 0 });
  });

  it('sem meta no departamento da conversa, nada acontece', async () => {
    await writeFile(
      join(painelDir, '.equipe', 'atribuicoes.json'),
      JSON.stringify({ oficina: { departamento: 'vendas', responsavel: 'ana' } }),
    );
    agoraMs = SEG08_BRT + 500 * 60_000;
    expect(await vigia().tickNow('manual')).toMatchObject({ alertas: 0 });
    expect(await notificacoes()).toEqual([]);
  });

  it('primeiro tick já em 100% gera só a notificação de estourada', async () => {
    agoraMs = SEG08_BRT + 120 * 60_000;
    expect(await vigia().tickNow('manual')).toMatchObject({ alertas: 1 });
    const notas = await notificacoes();
    expect(notas).toHaveLength(1);
    expect(String(notas[0]?.texto)).toContain('estourado');
    // Segundos ticks não repetem nem o 100% nem o 80%.
    expect(await vigia().tickNow('manual')).toMatchObject({ alertas: 0 });
    expect(await notificacoes()).toHaveLength(1);
  });

  it('tick que lança ainda reagenda e o tick seguinte roda', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const v = vigia();
      // Diretório no lugar do estado força o write atômico a lançar no tick.
      const estado = join(dataDir, '.sla-estado.json');
      await mkdir(estado, { recursive: true });
      await v.start();

      // Espera 80% no relógio injetado para que o tick tente gravar estado.
      agoraMs = SEG08_BRT + 80 * 60_000;
      await expect(v.tickNow('manual')).rejects.toThrow();

      await rm(estado, { recursive: true, force: true });
      await vi.advanceTimersByTimeAsync(2 * 60_000);
      for (let i = 0; i < 500; i++) {
        try {
          await readFile(estado, 'utf8');
          break;
        } catch {
          const { promise, resolve } = Promise.withResolvers<void>();
          setImmediate(resolve);
          await promise;
        }
      }

      // O timer reagendado rodou o tick automático e gravou o estado.
      const salvo = JSON.parse(await readFile(estado, 'utf8')) as Record<string, unknown>;
      expect(Object.keys(salvo).length).toBeGreaterThan(0);
      v.stop();
    } finally {
      vi.useRealTimers();
    }
  });
});
