import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';

beforeEach(() => {
  vi.resetModules();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('resolveOutboundMedia — materializa bytes ou reusa path', () => {
  it('grava os bytes num temp dentro do DATA_DIR e devolve o path', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const bytes = Buffer.from('imagem-fake-do-operador');
    const { resolveOutboundMedia } = await import('./outbound-media');
    const { abs, tmp } = await resolveOutboundMedia({ bytes });
    expect(abs.startsWith(dataDir + sep)).toBe(true);
    expect(tmp).toBe(abs);
    expect((await readFile(abs))).toEqual(bytes);
  });

  it('reusa mídia residente (absoluta ou relativa ao DATA_DIR) sem criar temp', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    await mkdir(join(dataDir, 'grupo-a', 'image'), { recursive: true });
    const file = join(dataDir, 'grupo-a', 'image', 'ja-existe.jpg');
    await writeFile(file, Buffer.from('x'));
    const { resolveOutboundMedia } = await import('./outbound-media');
    expect(await resolveOutboundMedia({ path: file })).toEqual({ abs: file, tmp: null });
    expect(await resolveOutboundMedia({ path: 'grupo-a/image/ja-existe.jpg' })).toEqual({ abs: file, tmp: null });
  });

  it('recusa caminho que não é mídia de chat, mesmo existindo', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    await writeFile(join(dataDir, 'api-tokens.json'), '[]');
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({ path: join(dataDir, 'api-tokens.json') })).rejects.toThrow(/não é mídia/);
    await expect(resolveOutboundMedia({ path: '/etc/hosts' })).rejects.toThrow(/não é mídia/);
  });

  it('lança "arquivo não encontrado" quando o path não existe', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({ path: 'grupo-a/image/nada.jpg' })).rejects.toThrow(/não encontrado/);
  });

  it('lança quando não vem nem path nem dataBase64', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(resolveOutboundMedia({})).rejects.toThrow();
  });

  it('não deixa o temp escapar do DATA_DIR (fica sob .tmp-outbound)', async () => {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    const { resolveOutboundMedia } = await import('./outbound-media');
    const { abs } = await resolveOutboundMedia({ bytes: Buffer.from('a') });
    expect(abs).toContain(`${sep}.tmp-outbound${sep}`);
    expect(existsSync(abs)).toBe(true);
  });
});

describe('midiaDeChatRelativa — allowlist de mídia para caminhos vindos do MCP', () => {
  async function comDataDir(): Promise<string> {
    const dataDir = await mkdtemp(join(tmpdir(), 'wac-data-'));
    vi.stubEnv('WAC_DATA_DIR', dataDir);
    return dataDir;
  }

  it('recusa caminhos absolutos fora do DATA_DIR (/etc/passwd, /proc/self/environ)', async () => {
    await comDataDir();
    const { midiaDeChatRelativa } = await import('./outbound-media');
    expect(() => midiaDeChatRelativa('/etc/passwd')).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('/proc/self/environ')).toThrow(/não é mídia/);
  });

  it('recusa DATA_DIR/api-tokens.json (não é dotfile, mas não é mídia)', async () => {
    const dataDir = await comDataDir();
    await writeFile(join(dataDir, 'api-tokens.json'), '[]');
    const { midiaDeChatRelativa } = await import('./outbound-media');
    expect(() => midiaDeChatRelativa(join(dataDir, 'api-tokens.json'))).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('api-tokens.json')).toThrow(/não é mídia/);
  });

  it('recusa traversal com .. (absoluto e relativo) e dotfiles', async () => {
    const dataDir = await comDataDir();
    const { midiaDeChatRelativa } = await import('./outbound-media');
    expect(() => midiaDeChatRelativa(`${dataDir}/grupo-a/image/../../api-tokens.json`)).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa(`${dataDir}/../etc/passwd`)).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('grupo-a/image/../../../etc/passwd')).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('../fora/image/x.jpg')).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa(join(dataDir, '.ia', 'image', 'x.jpg'))).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('grupo-a/image/.segredo')).toThrow(/não é mídia/);
    expect(() => midiaDeChatRelativa('grupo-a/messages.jsonl')).toThrow(/não é mídia/);
  });

  it('aceita mídia de chat dentro do DATA_DIR (absoluta ou relativa) e devolve o relativo', async () => {
    const dataDir = await comDataDir();
    const { midiaDeChatRelativa } = await import('./outbound-media');
    expect(midiaDeChatRelativa(join(dataDir, 'grupo-a', 'image', 'foto.jpg'))).toBe('grupo-a/image/foto.jpg');
    expect(midiaDeChatRelativa('grupo-a/document/contrato.pdf')).toBe('grupo-a/document/contrato.pdf');
    expect(midiaDeChatRelativa(join(dataDir, 'grupo-a', 'avatar.jpg'))).toBe('grupo-a/avatar.jpg');
  });

  it('resolveOutboundMedia recusa traversal absoluto que cai em api-tokens.json', async () => {
    const dataDir = await comDataDir();
    await writeFile(join(dataDir, 'api-tokens.json'), '[]');
    const { resolveOutboundMedia } = await import('./outbound-media');
    await expect(
      resolveOutboundMedia({ path: `${dataDir}/grupo-a/image/../../api-tokens.json` }),
    ).rejects.toThrow(/não é mídia/);
  });
});
