import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMOSTRAS_ONDA, lerOndas, ondasDoAudio } from './ondas.js';

describe('ondasDoAudio', () => {
  it('devolve 64 valores de 0 a 100, com o pico em 100', () => {
    const pcm = Array.from({ length: 6400 }, (_, i) => (i < 3200 ? 0.1 : 0.5) * (i % 2 ? 1 : -1));
    const ondas = ondasDoAudio(pcm);
    expect(ondas).toHaveLength(AMOSTRAS_ONDA);
    expect(Math.max(...ondas)).toBe(100);
    expect(ondas[0]).toBe(20);
    expect(ondas[63]).toBe(100);
  });

  it('silêncio e áudio curto demais dão ondas zeradas, sem quebrar', () => {
    expect([...ondasDoAudio(new Array(6400).fill(0))].every((v) => v === 0)).toBe(true);
    expect(ondasDoAudio([0.5, 0.2])).toHaveLength(AMOSTRAS_ONDA);
  });
});

describe('lerOndas', () => {
  it('lê ondas e duração de um áudio de verdade (ffmpeg)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ondas-'));
    try {
      const arq = join(dir, 'tom.ogg');
      execFileSync('ffmpeg', [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:duration=3',
        '-c:a',
        'libopus',
        arq,
      ]);
      const r = await lerOndas(arq);
      expect(r?.seconds).toBe(3);
      expect(r?.waveform).toHaveLength(AMOSTRAS_ONDA);
      expect(Math.max(...(r?.waveform ?? []))).toBe(100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('arquivo inexistente devolve null em vez de derrubar o envio', async () => {
    expect(await lerOndas('/nao/existe.ogg')).toBeNull();
  });
});
