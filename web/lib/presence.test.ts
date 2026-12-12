import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// O sidecar de presença deriva de DATA_DIR (resolvido no import de ./paths).
let tmp: string;
let mod: typeof import('./presence');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-presenca-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./presence');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function gravar(presences: Record<string, unknown>) {
  await writeFile(join(tmp, 'data', '.presence.json'), JSON.stringify({ version: 1, updatedAt: '', presences }));
}

describe('readPresence', () => {
  it('diz quem está digitando no grupo (só o número do participante)', async () => {
    await gravar({
      g: { chatJid: '1@g.us', participant: '5511999998888:3@s.whatsapp.net', state: 'composing', lastSeen: null, updatedAt: Date.now() },
    });
    expect(await mod.readPresence('g')).toEqual({ status: 'typing', lastSeen: null, participante: '5511999998888' });
  });

  it('sem participante conhecido, participante fica nulo', async () => {
    await gravar({ d: { chatJid: '2@s.whatsapp.net', participant: '', state: 'available', lastSeen: 10, updatedAt: Date.now() } });
    expect(await mod.readPresence('d')).toEqual({ status: 'online', lastSeen: 10, participante: null });
  });

  it('digitando velho demais vira só o visto por último', async () => {
    await gravar({ g: { chatJid: '1@g.us', participant: '55@s.whatsapp.net', state: 'composing', lastSeen: 5, updatedAt: Date.now() - 60_000 } });
    expect(await mod.readPresence('g')).toEqual({ status: 'offline', lastSeen: 5, participante: '55' });
  });

  it('chave composta lê o .presence.json da linha certa (slug puro dentro dele)', async () => {
    const oficina = join(tmp, 'data', 'linhas', 'oficina');
    await mkdir(oficina, { recursive: true });
    await writeFile(join(tmp, 'data', '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    // Mesmo slug nas duas linhas, presenças diferentes: não podem cruzar.
    await gravar({ d: { chatJid: '1@s.whatsapp.net', participant: '5511111111111@s.whatsapp.net', state: 'available', lastSeen: 1, updatedAt: Date.now() } });
    await writeFile(join(oficina, '.presence.json'), JSON.stringify({
      version: 1, updatedAt: '',
      presences: { d: { chatJid: '1@s.whatsapp.net', participant: '5522222222222@s.whatsapp.net', state: 'composing', lastSeen: 2, updatedAt: Date.now() } },
    }));
    expect(await mod.readPresence('oficina--d')).toEqual({ status: 'typing', lastSeen: 2, participante: '5522222222222' });
    expect(await mod.readPresence('d')).toEqual({ status: 'online', lastSeen: 1, participante: '5511111111111' });
  });
});
