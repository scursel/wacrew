import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Radar } from './radar.js';

function proximoCiclo(): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  setImmediate(resolve);
  return promise;
}

async function ate(cond: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (await cond()) return;
    await proximoCiclo();
  }
  throw new Error('condição não atingida');
}

describe('Radar: timer sobrevive a tick que lança', () => {
  let dir: string;

  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    dir = await mkdtemp(join(tmpdir(), 'wac-radar-timer-'));
    await mkdir(join(dir, 'dm-5511'), { recursive: true });
    await writeFile(
      join(dir, 'dm-5511', 'messages.jsonl'),
      `${JSON.stringify({
        id: 'm1',
        timestamp: new Date(Date.now() - 60 * 60_000).toISOString(),
        fromMe: false,
        type: 'text',
        senderName: 'Maria',
        text: 'oi',
      })}\n`,
      'utf8',
    );
  });

  afterEach(async () => {
    vi.useRealTimers();
    await rm(dir, { recursive: true, force: true });
  });

  it('tick que lança ainda reagenda e o tick seguinte roda', async () => {
    const radar = new Radar({
      dataDir: dir,
      lastActivityOf: () => null,
      phoneOf: () => null,
    });
    // Diretório no lugar do arquivo de status força o write atômico a lançar.
    await mkdir(join(dir, '.radar-status.json'), { recursive: true });
    await radar.start();

    await expect(radar.tickNow('manual')).rejects.toThrow();

    // Remove a obstrução: se o timer morreu, nada mais roda.
    await rm(join(dir, '.radar-status.json'), { recursive: true, force: true });
    await vi.advanceTimersByTimeAsync(16 * 60_000);
    await ate(async () => {
      try {
        await readFile(join(dir, '.radar-status.json'), 'utf8');
        return true;
      } catch {
        return false;
      }
    });

    const status = JSON.parse(await readFile(join(dir, '.radar-status.json'), 'utf8')) as {
      ultimaExecucao: string | null;
    };
    expect(status.ultimaExecucao).not.toBeNull();
    radar.stop();
  });
});
