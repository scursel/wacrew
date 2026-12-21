import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { AncorasGruposStore } from '../storage/ancorasGruposStore.js';
import { StatusStore } from '../storage/statusStore.js';
import { criarRastreador, criarShutdown, fecharServidorComPrazo } from './shutdown.js';

it('aguarda promessas em voo antes de sair (mensagem pendente é concluída)', async () => {
  const rastreador = criarRastreador();
  let liberar!: () => void;
  let terminou = false;
  const emVoo = new Promise<void>((resolve) => {
    liberar = resolve;
  }).then(() => {
    terminou = true;
  });
  rastreador.rastrear(emVoo);
  const ordem: string[] = [];
  let exitCode: number | null = null;
  const shutdown = criarShutdown({
    aguardarEmVoo: async () => {
      ordem.push('drenando');
      await rastreador.aguardar();
      ordem.push('drenado');
    },
    flush: [
      async () => {
        ordem.push('flush');
      },
    ],
    exit: (c) => {
      exitCode = c;
    },
    timeoutMs: 2_000,
  });
  const p = shutdown('SIGTERM');
  await Promise.resolve();
  expect(exitCode).toBe(null);
  expect(ordem).toEqual(['drenando']);
  liberar();
  await p;
  expect(terminou).toBe(true);
  expect(exitCode).toBe(0);
  expect(ordem).toEqual(['drenando', 'drenado', 'flush']);
});

it('não sai antes do prazo quando o server.close trava, e sai depois dele', async () => {
  let exitCode: number | null = null;
  const iniciado = Date.now();
  const shutdown = criarShutdown({
    fecharServidor: () => fecharServidorComPrazo({ close: () => {} }, 120),
    flush: [async () => {}],
    exit: (c) => {
      exitCode = c;
    },
    timeoutMs: 120,
  });
  await shutdown('SIGTERM');
  expect(exitCode).toBe(0);
  expect(Date.now() - iniciado).toBeGreaterThanOrEqual(100);
});

it('flush grava o debounce pendente de AncorasGruposStore e a fila do StatusStore', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'shutdown-flush-'));
  try {
    const ancoras = new AncorasGruposStore(dir);
    ancoras.registrar('grupo@g.us', {
      id: 'm1',
      timestampMs: 1_700_000_000_000,
      fromMe: false,
      sender: 'x',
    });
    const status = new StatusStore(dir);
    const gravacao = status.setConnection('open', null);
    // Sem flush explícito, o debounce de 500ms ainda não gravou.
    await status.flushPendente();
    await gravacao;
    await ancoras.flush();
    const { readFile } = await import('node:fs/promises');
    const sidecar = JSON.parse(await readFile(join(dir, '.ancoras-grupos.json'), 'utf8')) as {
      ancoras: Record<string, { id: string }>;
    };
    expect(sidecar.ancoras['grupo@g.us']?.id).toBe('m1');
    const st = JSON.parse(await readFile(join(dir, '.collector-status.json'), 'utf8')) as {
      connection: string;
    };
    expect(st.connection).toBe('open');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('shutdown ignora chamadas repetidas e não chama process.exit duas vezes', async () => {
  const exit = vi.fn();
  const shutdown = criarShutdown({ exit, timeoutMs: 500 });
  await Promise.all([shutdown('SIGINT'), shutdown('SIGTERM')]);
  expect(exit).toHaveBeenCalledTimes(1);
  expect(exit).toHaveBeenCalledWith(0);
});
