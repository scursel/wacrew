import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Fixture de 2 linhas: o MESMO slug `dm-5511...` existe nas duas com
// conteúdo, chats.json, avatar e config próprios. Sem registro, a suíte
// legada (remetente-leitura etc.) cobre a instalação de 1 linha idêntica.
let tmp: string;
let data: typeof import('./data');
let config: typeof import('./config');

const SLUG_DM = 'dm-5511999999999';
const msg = (o: Record<string, unknown>) =>
  `${JSON.stringify({ type: 'text', quotedText: null, mediaPath: null, groupJid: '120363@g.us', sender: '5511888888888@s.whatsapp.net', fromMe: false, ...o })}\n`;

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'wa-linhas-dados-'));
  const dir = join(tmp, 'data');
  const oficina = join(dir, 'linhas', 'oficina');
  await mkdir(dir, { recursive: true });

  await writeFile(join(dir, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '1111', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '2222', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  }));

  // Principal (raiz legada): DM + grupo, avatar na DM, chats.json próprio.
  await mkdir(join(dir, SLUG_DM), { recursive: true });
  await mkdir(join(dir, 'grupo-x'), { recursive: true });
  await mkdir(join(dir, 'grupo-novo'), { recursive: true });
  await writeFile(join(dir, SLUG_DM, 'messages.jsonl'),
    msg({ id: 'p1', timestamp: '2026-10-08T12:00:00Z', group: 'Cliente', text: 'oi da principal' }));
  await writeFile(join(dir, SLUG_DM, 'avatar.jpg'), 'x');
  await writeFile(join(dir, 'grupo-x', 'messages.jsonl'),
    msg({ id: 'p2', timestamp: '2026-10-08T12:01:00Z', group: 'Grupo X', text: 'grupo x' }));
  await writeFile(join(dir, '.chats.json'), JSON.stringify({
    version: 1, updatedAt: '',
    chats: { [SLUG_DM]: { pinned: true, pinnedAt: 5, muted: false, archived: false, markedAsUnread: false } },
  }));

  // Oficina (linhas/oficina): o MESMO slug de DM, outro conteúdo/estado.
  await mkdir(join(oficina, SLUG_DM, 'transcripts'), { recursive: true });
  await mkdir(join(oficina, 'grupo-y'), { recursive: true });
  await mkdir(join(oficina, 'grupo-novo-oficina'), { recursive: true });
  await writeFile(join(oficina, SLUG_DM, 'messages.jsonl'),
    msg({ id: 'o1', timestamp: '2026-10-08T12:02:00Z', group: 'Cliente', text: 'oi da oficina', type: 'image', mediaPath: `${SLUG_DM}/image/a.jpg` }));
  await writeFile(join(oficina, SLUG_DM, 'transcripts', 'a.jpg.txt'), 'transcrito da oficina');
  await writeFile(join(oficina, SLUG_DM, 'avatar.jpg'), 'x');
  await writeFile(join(oficina, 'grupo-y', 'messages.jsonl'),
    msg({ id: 'o2', timestamp: '2026-10-08T12:03:00Z', group: 'Grupo Y', text: 'grupo y' }));
  await writeFile(join(oficina, '.chats.json'), JSON.stringify({
    version: 1, updatedAt: '',
    chats: { [SLUG_DM]: { pinned: false, pinnedAt: null, muted: true, archived: true, markedAsUnread: false } },
  }));
  for (const [pasta, name] of [[dir, 'Maria Matriz'], [oficina, 'Maria Oficina']] as const) {
    await writeFile(join(pasta, '.contacts.json'), JSON.stringify({
      version: 1, contacts: { '5511999999999': { phone: '5511999999999', name } },
    }));
  }

  // groups.config por linha (na raiz do volume = pai de DATA_DIR).
  await writeFile(join(tmp, 'groups.config.json'), JSON.stringify([
    { id: '111@g.us', name: 'Grupo Novo', watch: true, slug: 'grupo-novo' },
  ]));
  await writeFile(join(tmp, 'groups-oficina.config.json'), JSON.stringify([
    { id: '222@g.us', name: 'Grupo Novo Oficina', watch: true, slug: 'grupo-novo-oficina' },
  ]));

  // Status do coletor por linha.
  await writeFile(join(oficina, '.collector-status.json'), JSON.stringify({ connection: 'qr', qr: 'QR-OFICINA' }));

  process.env.WAC_DATA_DIR = dir;
  data = await import('./data');
  config = await import('./config');
});

afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('listGroups com 2 linhas', () => {
  it('usa a agenda de cada linha na lista, na prévia e na ficha da mesma DM', async () => {
    const { dadosDoPainel } = await import('./painel-cliente');
    const groups = await data.listGroups();
    for (const [chave, nome] of [[SLUG_DM, 'Maria Matriz'], [`oficina--${SLUG_DM}`, 'Maria Oficina']] as const) {
      const resumo = await data.resumoDoGrupo(chave);
      expect(resumo?.name).toBe(nome);
      expect(resumo?.lastPreview).toMatch(new RegExp(`^${nome}: `));
      expect(groups.find((g) => g.chave === chave)).toMatchObject({ name: nome, lastPreview: resumo?.lastPreview });
      const registros = await data.readGroupRecords(chave);
      const painel = await dadosDoPainel({ slug: chave, nome, registros, avatarPath: null }, null);
      expect(painel).toMatchObject({ tipo: 'dm', pessoas: [{ nome }] });
    }
    expect(groups.find((g) => g.slug === 'grupo-x')?.name).toBe('Grupo X');
  });

  it('o encaminhamento mantém a chave e o destino do histórico ou da configuração da linha', async () => {
    const { GET } = await import('../app/api/groups/summary/route');
    const grupos = await (await GET()).json();
    expect(grupos).toEqual(expect.arrayContaining([
      expect.objectContaining({ chave: 'oficina--grupo-y', jid: '120363@g.us' }),
      expect.objectContaining({ chave: 'oficina--grupo-novo-oficina', jid: '222@g.us' }),
      expect.objectContaining({ chave: 'grupo-novo', jid: '111@g.us' }),
    ]));
  });

  it('enumera as duas linhas sem misturar slugs iguais', async () => {
    const groups = await data.listGroups();
    const dms = groups.filter((g) => g.slug === SLUG_DM);
    expect(dms).toHaveLength(2);
    expect(dms.map((g) => g.linha).sort()).toEqual(['oficina', 'principal']);
    expect(dms.map((g) => g.chave).sort()).toEqual([SLUG_DM, `oficina--${SLUG_DM}`]);

    const principal = dms.find((g) => g.linha === 'principal')!;
    const oficina = dms.find((g) => g.linha === 'oficina')!;
    expect(principal.lastPreview).toContain('oi da principal');
    expect(oficina.lastPreview).toContain('oi da oficina');
    // chats.json de cada linha, sem cruzar:
    expect(principal.pinned).toBe(true);
    expect(oficina.archived).toBe(true);
    expect(oficina.muted).toBe(true);
    // avatarPath: principal legado; oficina prefixado com o dataDir da linha.
    expect(principal.avatarPath).toBe(`${SLUG_DM}/avatar.jpg`);
    expect(oficina.avatarPath).toBe(`linhas/oficina/${SLUG_DM}/avatar.jpg`);
  });

  it('inclui monitorados sem mensagem das DUAS linhas, marcados por linha', async () => {
    const groups = await data.listGroups();
    const novoP = groups.find((g) => g.slug === 'grupo-novo');
    const novoO = groups.find((g) => g.slug === 'grupo-novo-oficina');
    expect(novoP).toMatchObject({ linha: 'principal', messageCount: 0 });
    expect(novoO).toMatchObject({ linha: 'oficina', chave: 'oficina--grupo-novo-oficina', messageCount: 0 });
    expect(groups.some((g) => g.slug === 'linhas')).toBe(false);
  });
});

describe('leitores por chave', () => {
  it('readGroupRecords/take pela chave composta só lê a pasta da Oficina', async () => {
    expect((await data.readGroupRecords(`oficina--${SLUG_DM}`)).map((m) => m.text)).toEqual(['oi da oficina']);
    expect((await data.readGroupRecords(SLUG_DM)).map((m) => m.text)).toEqual(['oi da principal']);
    expect(await data.countGroupMessages(`oficina--${SLUG_DM}`)).toBe(1);
  });

  it('readGroupMessages prefixa o mediaPath da linha e lê a transcrição dela', async () => {
    const views = await data.readGroupMessages(`oficina--${SLUG_DM}`);
    expect(views).toHaveLength(1);
    expect(views[0].mediaPath).toBe(`linhas/oficina/${SLUG_DM}/image/a.jpg`);
    expect(views[0].transcript).toBe('transcrito da oficina');
  });

  it('readStatus(linha) lê o status do coletor daquela linha', async () => {
    expect((await config.readStatus('oficina')).connection).toBe('qr');
    expect((await config.readStatus('oficina')).qr).toBe('QR-OFICINA');
    // Sem o arquivo da padrão na fixture: offline, como hoje sem sidecar.
    expect((await config.readStatus()).connection).toBe('offline');
  });
});
