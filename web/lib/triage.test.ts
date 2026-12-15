import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// .triage.json deriva de DATA_DIR (resolvido no import de ./paths a partir de
// WAC_DATA_DIR). Seta a env e importa dinamicamente pra não tocar o data/ real.
let tmp: string;
let mod: typeof import('./triage');

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-triage-'));
  await mkdir(join(tmp, 'data'), { recursive: true });
  process.env.WAC_DATA_DIR = join(tmp, 'data');
  mod = await import('./triage');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const TRIAGE = () => join(tmp, 'data', '.triage.json');

describe('setAlert / readTriage.alertar', () => {
  it('default vazio', async () => {
    expect((await mod.readTriage()).alertar).toEqual({});
  });

  it('liga, é idempotente, e desliga remove a chave', async () => {
    await mod.setAlert('dm-1', true);
    await mod.setAlert('dm-1', true); // idempotente
    expect((await mod.readTriage()).alertar).toEqual({ 'dm-1': true });

    await mod.setAlert('dm-1', false);
    expect((await mod.readTriage()).alertar['dm-1']).toBeUndefined();
  });

  it('normaliza a chave com slugify (nome de grupo cru vira slug da pasta)', async () => {
    // Regressão: o notifier faz fs.watch em data/<slug>/; nome cru gerava ENOENT.
    await mod.setAlert('Acme Corp', true);
    const state = await mod.readTriage();
    expect(state.alertar['acme-corp']).toBe(true);
    expect(state.alertar['Acme Corp']).toBeUndefined();
    await mod.setAlert('Acme Corp', false); // desliga pela mesma chave crua
    expect((await mod.readTriage()).alertar['acme-corp']).toBeUndefined();
  });

  it('setTypos: default off, liga, desliga, normaliza chave', async () => {
    // default ausente = OFF
    expect((await mod.readTriage()).typos['grupo-novo']).toBeUndefined();
    // liga
    await mod.setTypos('grupo-novo', true);
    expect((await mod.readTriage()).typos['grupo-novo']).toBe(true);
    // chave crua (nome com espaço/maiúscula) normaliza pro mesmo slug
    await mod.setTypos('Acme Corp', true);
    expect((await mod.readTriage()).typos['acme-corp']).toBe(true);
    // desliga remove a chave
    await mod.setTypos('grupo-novo', false);
    expect((await mod.readTriage()).typos['grupo-novo']).toBeUndefined();
  });

  it('readTriage normaliza typos corrompido (descarta não-true)', async () => {
    await mod.setTypos('ok2', true);
    // injeta lixo direto no arquivo
    const raw = JSON.parse(await readFile(TRIAGE(), 'utf8'));
    raw.typos.lixo = 'sim';
    raw.typos.falso = false;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(TRIAGE(), JSON.stringify(raw), 'utf8');
    const state = await mod.readTriage();
    expect(state.typos.ok2).toBe(true);
    expect(state.typos.lixo).toBeUndefined();
    expect(state.typos.falso).toBeUndefined();
  });

  it('não afeta outros campos da triagem', async () => {
    await mod.setNote('grupo-x', 'cliente VIP');
    await mod.setAlert('grupo-x', true);
    const state = await mod.readTriage();
    expect(state.alertar['grupo-x']).toBe(true);
    expect(state.notes['grupo-x']).toBe('cliente VIP');
  });

  it('readTriage normaliza alertar corrompido (descarta não-boolean)', async () => {
    await mod.setAlert('ok', true);
    // injeta lixo direto no arquivo
    const raw = JSON.parse(await readFile(TRIAGE(), 'utf8'));
    raw.alertar.lixo = 'sim';
    raw.alertar.numero = 1;
    const { writeFile } = await import('node:fs/promises');
    await writeFile(TRIAGE(), JSON.stringify(raw), 'utf8');
    const state = await mod.readTriage();
    expect(state.alertar.ok).toBe(true);
    expect(state.alertar.lixo).toBeUndefined();
    expect(state.alertar.numero).toBeUndefined();
  });
});

describe('setLatenciaMaxima', () => {
  it('grava segundos inteiros; null ou 0 remove; leitura ignora lixo', async () => {
    await mod.setLatenciaMaxima('dm-9', 900.4);
    expect((await mod.readTriage()).latenciaMaxima).toEqual({ 'dm-9': 900 });
    await mod.setLatenciaMaxima('dm-9', null);
    expect((await mod.readTriage()).latenciaMaxima['dm-9']).toBeUndefined();
    await writeFile(TRIAGE(), JSON.stringify({ latenciaMaxima: { a: -1, b: 'x', c: 30 } }));
    expect((await mod.readTriage()).latenciaMaxima).toEqual({ c: 30 });
  });
});

describe('setStatus sincroniza o corte resolved (F6)', () => {
  it('cenário 1: resolvida posta como pendente apaga o corte e não volta a resolvida', async () => {
    await mod.setResolved('conv-pendente', '2026-11-25T10:00:00.000Z');
    await mod.setStatus('conv-pendente', 'pendente');
    const s = await mod.readTriage();
    expect(s.status['conv-pendente']).toBe('pendente');
    expect(s.resolved['conv-pendente']).toBeUndefined();
  });

  it('cenário 2: resolvida depois de mensagem nova grava corte novo (e limpa o snooze)', async () => {
    const corteAntigo = '2026-11-25T10:00:00.000Z';
    const msgNova = '2026-11-25T12:00:00.000Z';
    await mod.setResolved('conv-re-resolvida', corteAntigo);
    await mod.setSnooze('conv-re-resolvida', '2099-01-01T00:00:00.000Z');
    await mod.setStatus('conv-re-resolvida', 'resolvida');
    const s = await mod.readTriage();
    expect(s.status['conv-re-resolvida']).toBe('resolvida');
    expect(s.snoozedUntil['conv-re-resolvida']).toBeUndefined();
    // O corte novo passa da mensagem que reabriu a conversa: ela não continua "aberta".
    expect(Date.parse(s.resolved['conv-re-resolvida'] ?? '')).toBeGreaterThan(Date.parse(msgNova));
  });

  it('aberta e null (reabrir) também apagam o corte', async () => {
    await mod.setResolved('conv-reaberta', '2026-11-25T10:00:00.000Z');
    await mod.setStatus('conv-reaberta', 'aberta');
    expect((await mod.readTriage()).resolved['conv-reaberta']).toBeUndefined();

    await mod.setResolved('conv-reaberta-2', '2026-11-25T10:00:00.000Z');
    await mod.setStatus('conv-reaberta-2', null);
    const s = await mod.readTriage();
    expect(s.resolved['conv-reaberta-2']).toBeUndefined();
    expect(s.status['conv-reaberta-2']).toBeUndefined();
  });

  it('adiada não cria corte de resolvida', async () => {
    await mod.setStatus('conv-adiada', 'adiada');
    const s = await mod.readTriage();
    expect(s.status['conv-adiada']).toBe('adiada');
    expect(s.resolved['conv-adiada']).toBeUndefined();
  });
});

describe('setSinalIgnorado', () => {
  it('grava timestamp ISO ao ignorar e remove a chave ao desfazer', async () => {
    await mod.setSinalIgnorado('acme|espera', true);
    const t1 = await mod.readTriage();
    expect(typeof t1.sinaisIgnorados['acme|espera']).toBe('string');
    await mod.setSinalIgnorado('acme|espera', false);
    const t2 = await mod.readTriage();
    expect(t2.sinaisIgnorados['acme|espera']).toBeUndefined();
  });
});

describe('multi-linha: chave composta nos mapas de triagem', () => {
  it('setter não destrói o -- e grava sob a chave da linha (principal fica legado)', async () => {
    await writeFile(join(tmp, 'data', '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    await mod.setAlert('oficina--dm-5511999999999', true);
    await mod.setAutonomo('oficina--dm-5511999999999', true);
    await mod.setMuted('oficina--dm-5511999999999', true);
    await mod.setNote('oficina--dm-5511999999999', 'nota');
    const s = await mod.readTriage();
    expect(s.alertar['oficina--dm-5511999999999']).toBe(true);
    expect(s.alertar['oficina-dm-5511999999999']).toBeUndefined();
    expect(s.autonomo['oficina--dm-5511999999999']).toBe(true);
    expect(s.muted['oficina--dm-5511999999999']).toBe(true);
    expect(s.muted['dm-5511999999999']).toBeUndefined();
    expect(s.notes['oficina--dm-5511999999999']).toBe('nota');
    // A principal continua no slug puro, byte a byte como antes da feature.
    await mod.setMuted('dm-5511999999999', true);
    expect((await mod.readTriage()).muted['dm-5511999999999']).toBe(true);
  });
});

describe('setEtiquetasPadrao', () => {
  it('default vazio e união sem duplicar', async () => {
    expect((await mod.readTriage()).etiquetasPadrao).toEqual([]);
    expect(await mod.setEtiquetasPadrao(['pneu', 'oleo-revisao'])).toEqual(['pneu', 'oleo-revisao']);
    expect(await mod.setEtiquetasPadrao(['oleo-revisao', 'freios', ' pneu '])).toEqual(['pneu', 'oleo-revisao', 'freios']);
    expect((await mod.readTriage()).etiquetasPadrao).toEqual(['pneu', 'oleo-revisao', 'freios']);
  });
});

describe('triage-baseline e helpers de visto compartilhado', () => {
  it('garantirBaseline grava uma única vez em .triage-baseline.json e lerBaseline lê sem escrever', async () => {
    const baselineMod = await import('./triage-baseline');
    expect(await baselineMod.lerBaseline()).toBeNull();
    const b1 = await baselineMod.garantirBaseline('2026-12-15T10:00:00.000Z');
    const b2 = await baselineMod.garantirBaseline('2026-12-15T12:00:00.000Z');
    expect(b1).toBe('2026-12-15T10:00:00.000Z');
    expect(b2).toBe('2026-12-15T10:00:00.000Z');
    expect(await baselineMod.lerBaseline()).toBe('2026-12-15T10:00:00.000Z');
  });

  it('maxIso compara por instante real (incluindo fuso -03:00 vs Z)', () => {
    // 10:00-03:00 === 13:00Z > 12:00Z
    expect(mod.maxIso('2026-12-15T12:00:00.000Z', '2026-12-15T10:00:00-03:00')).toBe('2026-12-15T10:00:00-03:00');
    expect(mod.maxIso(null, undefined, '')).toBeNull();
  });

  it('vistoEfetivo pega o maior instante entre todos os irmãos e baseline (impede inundação no dia 1)', () => {
    const lastSeen = { 'dm-tel': '2026-12-14T08:00:00.000Z', 'dm-lid': '2026-12-15T11:00:00.000Z' };
    const baseline = '2026-12-15T10:00:00.000Z';
    expect(mod.vistoEfetivo(lastSeen, ['dm-tel', 'dm-lid'], baseline)).toBe('2026-12-15T11:00:00.000Z');
    expect(mod.vistoEfetivo(lastSeen, ['dm-tel'], baseline)).toBe('2026-12-15T10:00:00.000Z');
    expect(mod.vistoEfetivo(lastSeen, ['dm-novo'], baseline)).toBe('2026-12-15T10:00:00.000Z');
    expect(mod.vistoEfetivo({}, ['dm-novo'], null)).toBeNull();
  });

  it('temMensagemNova: true para msg > vistoEm ou markedUnread; false para msg <= vistoEm ou vistoEm null', () => {
    expect(mod.temMensagemNova({ ultimaMsgEm: '2026-12-15T10:05:00.000Z', vistoEm: '2026-12-15T10:00:00.000Z' })).toBe(true);
    expect(mod.temMensagemNova({ ultimaMsgEm: '2026-12-15T09:59:00.000Z', vistoEm: '2026-12-15T10:00:00.000Z' })).toBe(false);
    expect(mod.temMensagemNova({ ultimaMsgEm: '2026-12-15T09:59:00.000Z', vistoEm: '2026-12-15T10:00:00.000Z', markedUnread: true })).toBe(true);
    expect(mod.temMensagemNova({ ultimaMsgEm: '2026-12-15T10:05:00.000Z', vistoEm: null })).toBe(false);
  });

  it('mesclarVistos mantém o maior instante por chave entre mapas (incluindo visto pessoal mais novo que compartilhado)', () => {
    expect(
      mod.mesclarVistos(
        { a: '2026-12-15T09:00:00.000Z', b: '2026-12-15T11:00:00.000Z' },
        { a: '2026-12-15T10:00:00.000Z', c: '2026-12-15T08:00:00.000Z' },
      ),
    ).toEqual({
      a: '2026-12-15T10:00:00.000Z',
      b: '2026-12-15T11:00:00.000Z',
      c: '2026-12-15T08:00:00.000Z',
    });
  });
});
