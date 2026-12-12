import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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

  it('bloqueia o registro de linhas e o lock do supervisor como mídia', async () => {
    const { safeDataPath } = await import('./paths');
    expect(() => safeDataPath('.linhas.json')).toThrow(/oculta/);
    expect(() => safeDataPath('.supervisor.lock')).toThrow(/oculta/);
  });
});

describe('caminhos por linha (multi-linha)', () => {
  async function comRegistro() {
    await writeFile(join(dir, '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1111', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '2222', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    return import('./paths');
  }

  it('safeDataPathLinha resolve dentro do DATA_DIR da linha e bloqueia fuga/dotfile', async () => {
    const { safeDataPathLinha } = await comRegistro();
    expect(safeDataPathLinha('oficina', 'dm-1', 'messages.jsonl')).toBe(join(dir, 'linhas', 'oficina', 'dm-1', 'messages.jsonl'));
    expect(safeDataPathLinha('principal', 'dm-1')).toBe(join(dir, 'dm-1'));
    expect(() => safeDataPathLinha('oficina', '..', '..', 'fora')).toThrow(/fora de DATA_DIR/);
    expect(() => safeDataPathLinha('oficina', '.linhas.json')).toThrow(/oculta/);
    expect(() => safeDataPathLinha('fantasma', 'x')).toThrow(/linha desconhecida/);
  });

  it('arquivos internos e groups.config da linha', async () => {
    const p = await comRegistro();
    expect(p.statusFileDaLinha()).toBe(join(dir, '.collector-status.json'));
    expect(p.statusFileDaLinha('oficina')).toBe(join(dir, 'linhas', 'oficina', '.collector-status.json'));
    expect(p.presenceFileDaLinha('oficina')).toBe(join(dir, 'linhas', 'oficina', '.presence.json'));
    expect(p.contactsFileDaLinha('oficina')).toBe(join(dir, 'linhas', 'oficina', '.contacts.json'));
    expect(p.chatsFileDaLinha('oficina')).toBe(join(dir, 'linhas', 'oficina', '.chats.json'));
    expect(p.groupsConfigDaLinha()).toBe(join(dir, '..', 'groups.config.json'));
    expect(p.groupsConfigDaLinha('oficina')).toBe(join(dir, '..', 'groups-oficina.config.json'));
  });

  it('controlUrlDaLinha: padrão é a porta de hoje; desconhecida lança', async () => {
    const p = await comRegistro();
    expect(p.controlUrlDaLinha()).toBe('http://127.0.0.1:4310');
    expect(p.controlUrlDaLinha('principal')).toBe('http://127.0.0.1:4310');
    expect(p.controlUrlDaLinha('oficina')).toBe('http://127.0.0.1:4311');
    expect(() => p.controlUrlDaLinha('fantasma')).toThrow(/linha desconhecida/);
  });

  it('sem registro, a padrão sintetizada mantém os caminhos de hoje', async () => {
    const p = await import('./paths');
    expect(p.statusFileDaLinha()).toBe(join(dir, '.collector-status.json'));
    expect(p.safeDataPathLinha('principal', 'dm-1')).toBe(join(dir, 'dm-1'));
    expect(p.controlUrlDaLinha()).toBe('http://127.0.0.1:4310');
  });
});

describe('bloquearDotfile', () => {
  it('rejeita qualquer segmento oculto em caminho absoluto', async () => {
    const { bloquearDotfile } = await import('./paths');
    expect(bloquearDotfile('/tmp/ok/video.mp4')).toBe('/tmp/ok/video.mp4');
    expect(() => bloquearDotfile('/tmp/.ia/modelos.json')).toThrow(/oculta/);
  });
});
