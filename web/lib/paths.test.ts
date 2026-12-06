import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let dir = '';

beforeEach(async () => {
  vi.resetModules();
  dir = await mkdtemp(join(tmpdir(), 'paths-'));
  vi.stubEnv('WAC_DATA_DIR', dir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

describe('safeDataPath', () => {
  it('aceita caminho normal dentro de DATA_DIR e bloqueia ../', async () => {
    const { safeDataPath } = await import('./paths');
    expect(safeDataPath('grupo', 'audio', 'a.ogg')).toBe(join(dir, 'grupo', 'audio', 'a.ogg'));
    expect(() => safeDataPath('..', 'fora')).toThrow(/fora de DATA_DIR/);
  });

  it('bloqueia dotfile e dot-dir sensíveis, mas deixa dot-dir interno de trabalho', async () => {
    const { safeDataPath } = await import('./paths');
    for (const p of ['.ia/modelos.json', '.google/token.json', '.equipe/usuarios.json', '.webhooks.json']) {
      expect(() => safeDataPath(p)).toThrow(/oculta/);
    }
    expect(safeDataPath('.tmp-outbound', 'a')).toBe(join(dir, '.tmp-outbound', 'a'));
  });
});

describe('bloquearDotfile', () => {
  it('rejeita qualquer segmento oculto em caminho absoluto', async () => {
    const { bloquearDotfile } = await import('./paths');
    expect(bloquearDotfile('/tmp/ok/video.mp4')).toBe('/tmp/ok/video.mp4');
    expect(() => bloquearDotfile('/tmp/.ia/modelos.json')).toThrow(/oculta/);
  });
});
