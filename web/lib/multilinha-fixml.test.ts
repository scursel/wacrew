import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regressões da revisão multi-linha (F1–F14): cada caso roda com 1 linha
 * (legado byte-idêntico) e com 2 linhas (principal + oficina, mesmo `dm-X`
 * nas duas). O registro é injetado via mock de `./paths` nos módulos que
 * leem o registro do painel em tempo de chamada.
 */
const REGISTRO = vi.hoisted(() => ({
  versao: 1 as const,
  linhas: [
    {
      id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1234',
      controlPort: 4310, dataDir: '.', authDir: '../auth',
      groupsConfig: '../groups.config.json', padrao: true, ativa: true,
    },
    {
      id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '9876',
      controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina',
      groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true,
    },
  ],
}));

vi.mock('./paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./paths')>();
  return {
    ...actual,
    registroDeLinhas: () => REGISTRO,
    controlUrlDaLinha: (id?: string) => `http://127.0.0.1:${id === 'oficina' ? 4311 : 4310}`,
    safeDataPathLinha: (id: string | undefined, ...parts: string[]) =>
      join('/painel/data', ...(id === 'oficina' ? ['linhas/oficina'] : []), ...parts),
  };
});

import { ehCaminhoDeMidia, linhaDoCaminhoMidia, slugDoCaminho } from './caminho-midia';
import { aprovarJob, criarJob, listarJobs } from './jobs';
import { idDeLinhaValido, validarRegistroLinhas, type RegistroLinhas } from './linhas';
import { candidatosDoInbox } from './inbox';
import { listaDoAtendente } from './equipe/lista';
import { adicionarNotaInterna, lerNotasInternas } from './notas-internas';
import type { GroupSummary } from './data';

const registroValido = () => JSON.parse(JSON.stringify(REGISTRO)) as RegistroLinhas;

describe('F12/F11 — id e porta do registro', () => {
  it('idDeLinhaValido recusa `--` e hífen final, aceita hífen simples', () => {
    expect(idDeLinhaValido('a--b')).toBe(false);
    expect(idDeLinhaValido('oficina-')).toBe(false);
    expect(idDeLinhaValido('vendas-norte')).toBe(true);
    expect(idDeLinhaValido('a')).toBe(true);
    expect(idDeLinhaValido('oficina')).toBe(true);
  });

  it('validarRegistroLinhas rejeita id com -- e portas reservadas (painel/transcritor)', () => {
    const comIdRuim = registroValido();
    comIdRuim.linhas[1].id = 'a--b';
    expect(() => validarRegistroLinhas(comIdRuim)).toThrow(/id .*inválido/);

    const comPortaPainel = registroValido();
    comPortaPainel.linhas[1].controlPort = 3000;
    expect(() => validarRegistroLinhas(comPortaPainel)).toThrow(/reservada/);

    const comPortaTranscritor = registroValido();
    comPortaTranscritor.linhas[1].controlPort = 4320;
    expect(() => validarRegistroLinhas(comPortaTranscritor)).toThrow(/reservada/);
  });

  it('registro válido de 2 linhas continua aceito', () => {
    expect(validarRegistroLinhas(registroValido()).linhas).toHaveLength(2);
  });
});

describe('F5 — caminho de mídia ciente do registro', () => {
  it('1 linha (registro sintetizado): comportamento legado', () => {
    expect(ehCaminhoDeMidia('grupo-a/audio/x.ogg', { versao: 1, linhas: [REGISTRO.linhas[0]] })).toBe(true);
    expect(ehCaminhoDeMidia('grupo-a/avatar.jpg', { versao: 1, linhas: [REGISTRO.linhas[0]] })).toBe(true);
  });

  it('2 linhas: prefixo linhas/oficina com mídia e avatar', () => {
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/audio/x.ogg', REGISTRO)).toBe(true);
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/avatar.jpg', REGISTRO)).toBe(true);
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/document/contrato.pdf', REGISTRO)).toBe(true);
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/messages.jsonl', REGISTRO)).toBe(false);
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/audio/x.jsonl', REGISTRO)).toBe(false);
    expect(ehCaminhoDeMidia('linhas/oficina/dm-5511/audio/../../segredo.json', REGISTRO)).toBe(false);
  });

  it('slugDoCaminho devolve a CHAVE completa na 2ª linha e o puro na padrão', () => {
    expect(slugDoCaminho('linhas/oficina/dm-5511/audio/x.ogg', REGISTRO)).toBe('oficina--dm-5511');
    expect(slugDoCaminho('linhas/oficina/dm-5511/avatar.jpg', REGISTRO)).toBe('oficina--dm-5511');
    expect(slugDoCaminho('dm-5511/audio/x.ogg', REGISTRO)).toBe('dm-5511');
    expect(linhaDoCaminhoMidia('linhas/oficina/dm-5511/audio/x.ogg', REGISTRO)).toBe('oficina');
    expect(linhaDoCaminhoMidia('dm-5511/audio/x.ogg', REGISTRO)).toBe('principal');
  });

  it('conversa legada chamada "linhas" (1 linha) continua sendo mídia', () => {
    const uma = { versao: 1, linhas: [REGISTRO.linhas[0]] } as RegistroLinhas;
    expect(ehCaminhoDeMidia('linhas/audio/x.ogg', uma)).toBe(true);
    expect(slugDoCaminho('linhas/audio/x.ogg', uma)).toBe('linhas');
  });
});

describe('F1 — jobs roteados por linha', () => {
  const chamadas: string[] = [];
  beforeEach(() => {
    chamadas.length = 0;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push(String(url));
      const u = String(url);
      if (u.endsWith('/jobs') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { chave: string };
        return new Response(JSON.stringify({ ok: true, job: { id: 'job-novo', chave: body.chave, slug: 'dm-1', estado: 'agendada' } }), { status: 200 });
      }
      if (u.includes('/jobs/')) {
        return new Response(JSON.stringify({ ok: true, job: { id: 'job-x', estado: 'agendada' } }), { status: 200 });
      }
      if (u.includes(':4311/jobs')) {
        return new Response(JSON.stringify({ ok: true, jobs: [{ id: 'job-oficina', chave: 'oficina--dm-1', slug: 'dm-1', estado: 'aguardando_aprovacao' }] }), { status: 200 });
      }
      if (u.includes(':4310/jobs')) {
        return new Response(JSON.stringify({ ok: true, jobs: [{ id: 'job-principal', chave: 'dm-1', slug: 'dm-1', estado: 'aguardando_aprovacao' }] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('criarJob com chave da Oficina bate na porta dela, não na padrão', async () => {
    const job = await criarJob({
      tipo: 'followup-orcamento', chave: 'oficina--dm-5511', slug: 'dm-5511',
      jid: '5511@s.whatsapp.net', texto: 'oi',
    });
    expect(chamadas[0]).toContain(':4311/jobs');
    expect(job.linha).toBe('oficina');
  });

  it('criarJob com chave da padrão (1 linha legada) bate na porta padrão', async () => {
    await criarJob({
      tipo: 'csat', chave: 'dm-5511', slug: 'dm-5511',
      jid: '5511@s.whatsapp.net', texto: 'oi', payload: { linha: 'principal' },
    });
    expect(chamadas[0]).toContain(':4310/jobs');
  });

  it('listarJobs varre as linhas ativas e anota a linha dona', async () => {
    const jobs = await listarJobs();
    expect(jobs.map((j) => [j.id, j.linha])).toEqual([
      ['job-principal', 'principal'],
      ['job-oficina', 'oficina'],
    ]);
  });

  it('aprovarJob resolve a linha dona pelo id', async () => {
    await aprovarJob('job-oficina');
    expect(chamadas.some((u) => u.includes(':4311/jobs/job-oficina/aprovar'))).toBe(true);
    expect(chamadas.some((u) => u.includes(':4310/jobs/job-oficina/aprovar'))).toBe(false);
  });
});

const grupo = (parcial: Partial<GroupSummary>): GroupSummary => ({
  slug: 'dm-5511', name: 'Cliente', messageCount: 1, lastTimestamp: '2026-12-12T10:00:00.000Z',
  avatarPath: null, lastPreview: 'oi', unread: 1, ...parcial,
} as GroupSummary);

describe('F4 — equipe só enxerga a própria linha (mesmo dm-X nas duas)', () => {
  const principal = grupo({ slug: 'dm-5511', linha: 'principal', chave: 'dm-5511', name: 'Principal', unread: 1 });
  const oficina = grupo({ slug: 'dm-5511', linha: 'oficina', chave: 'oficina--dm-5511', name: 'Oficina', unread: 2, lastTimestamp: '2026-12-12T11:00:00.000Z' });

  it('candidatosDoInbox: liberado só na principal não recebe a Oficina', () => {
    const out = candidatosDoInbox([principal, oficina], {}, { slugs: new Set(['dm-5511']) });
    expect(out.map((g) => g.chave)).toEqual(['dm-5511']);
  });

  it('candidatosDoInbox: liberado na Oficina recebe só a Oficina', () => {
    const out = candidatosDoInbox([principal, oficina], {}, { slugs: new Set(['oficina--dm-5511']) });
    expect(out.map((g) => g.chave)).toEqual(['oficina--dm-5511']);
  });

  it('listaDoAtendente não funde as duas linhas num item só', () => {
    const out = listaDoAtendente([principal, oficina], new Set(['dm-5511', 'oficina--dm-5511']));
    expect(out).toHaveLength(2);
    expect(out.map((g) => g.slug).sort()).toEqual(['dm-5511', 'oficina--dm-5511']);
    const daOficina = out.find((g) => g.slug === 'oficina--dm-5511');
    expect(daOficina?.name).toBe('Oficina');
    expect(daOficina?.unread).toBe(2);
  });

  it('listaDoAtendente restrito à principal devolve só o item dela', () => {
    const out = listaDoAtendente([principal, oficina], new Set(['dm-5511']));
    expect(out).toHaveLength(1);
    expect(out[0]?.name).toBe('Principal');
    expect(out[0]?.unread).toBe(1);
  });
});

describe('F8 — notas internas na pasta da linha', () => {
  let raiz: string;
  beforeEach(async () => {
    raiz = await mkdtemp(join(tmpdir(), 'wac-notas-ml-'));
  });
  afterEach(async () => {
    await rm(raiz, { recursive: true, force: true });
  });

  it('chave da Oficina grava em linhas/oficina/<slug>/, nunca na raiz', async () => {
    await adicionarNotaInterna('oficina--dm-5511', { autor: 'ana', autorNome: 'Ana', texto: 'verificar pneu' }, raiz);
    expect(existsSync(join(raiz, 'linhas', 'oficina', 'dm-5511', 'notas-internas.jsonl'))).toBe(true);
    expect(existsSync(join(raiz, 'oficina--dm-5511'))).toBe(false);
    const lidas = await lerNotasInternas('oficina--dm-5511', raiz);
    expect(lidas.map((n) => n.texto)).toEqual(['verificar pneu']);
  });

  it('slug puro (padrão) grava na raiz da linha, como hoje', async () => {
    await adicionarNotaInterna('dm-5511', { autor: 'ana', autorNome: 'Ana', texto: 'ok' }, raiz);
    expect(existsSync(join(raiz, 'dm-5511', 'notas-internas.jsonl'))).toBe(true);
  });
});

describe('F2/F3 — dsSendMedia remoto carrega slug/linha no multipart', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('WAC_MCP_REMOTE', '1');
    vi.stubEnv('WAC_CLOUD_URL', 'https://nuvem.exemplo');
    vi.stubEnv('WAC_CLOUD_USER', 'u');
    vi.stubEnv('WAC_CLOUD_PASS', 'p');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('form inclui slug (chave) e linha do destino', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-midia-'));
    try {
      const file = join(dir, 'foto.jpg');
      const { writeFile } = await import('node:fs/promises');
      await writeFile(file, Buffer.from('bytes'));
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"ok":true}', { status: 200 }));
      const { dsSendMedia } = await import('./data-source');
      await dsSendMedia({
        jid: '5511@s.whatsapp.net', kind: 'image', path: file,
        slug: 'oficina--dm-5511', linha: 'oficina', mimetype: 'image/jpeg', fileName: 'foto.jpg',
      });
      const form = (fetchSpy.mock.calls[0]![1] as RequestInit).body as FormData;
      expect(form.get('slug')).toBe('oficina--dm-5511');
      expect(form.get('linha')).toBe('oficina');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
