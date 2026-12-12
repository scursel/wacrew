import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Radar } from './radar.js';

// Fatia 4 (multi-linha): o radar do filho lê o .triage.json GLOBAL do painel
// (via triageFile) e resolve o mute pela chave composta da sua linha.
// Sem linha/triageFile, o comportamento é o legado (slug puro no DATA_DIR).

describe('Radar multi-linha: muted pela chave da linha', () => {
  let dir: string;
  let triageGlobal: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'wac-radar-linha-'));
    triageGlobal = join(dir, 'triage-global.json');
    await mkdir(join(dir, 'dm-5511'), { recursive: true });
    await writeFile(
      join(dir, 'dm-5511', 'messages.jsonl'),
      `${JSON.stringify({
        id: 'm1',
        timestamp: '2026-12-12T12:00:00.000Z',
        fromMe: false,
        type: 'text',
        senderName: 'Maria',
        text: 'oi',
      })}\n`,
      'utf8',
    );
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function radarCom(linhaId?: string, triageFile?: string): Radar {
    return new Radar({
      dataDir: dir,
      lastActivityOf: () => null,
      phoneOf: () => null,
      linhaId,
      triageFile,
    });
  }

  async function entradasDe(radar: Radar) {
    const coletar = (
      radar as unknown as { coletarEntradas(): Promise<Array<{ slug: string; muted: boolean }>> }
    ).coletarEntradas;
    return coletar.call(radar);
  }

  it('oficina respeita muted["oficina--dm-5511"] do arquivo global e ignora o slug puro da principal', async () => {
    await writeFile(
      triageGlobal,
      JSON.stringify({ muted: { 'dm-5511': false, 'oficina--dm-5511': true } }),
      'utf8',
    );
    const entradas = await entradasDe(radarCom('oficina', triageGlobal));
    expect(entradas).toEqual([expect.objectContaining({ slug: 'dm-5511', muted: true })]);

    const principal = await entradasDe(radarCom('principal', triageGlobal));
    expect(principal).toEqual([expect.objectContaining({ slug: 'dm-5511', muted: false })]);
  });

  it('sem triageFile, lê o .triage.json do DATA_DIR como hoje (slug puro)', async () => {
    await writeFile(
      join(dir, '.triage.json'),
      JSON.stringify({ muted: { 'dm-5511': true } }),
      'utf8',
    );
    const entradas = await entradasDe(radarCom());
    expect(entradas).toEqual([expect.objectContaining({ slug: 'dm-5511', muted: true })]);
  });
});
