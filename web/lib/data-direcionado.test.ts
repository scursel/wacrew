import { describe, expect, it, vi } from 'vitest';

// DATA_DIR sai do import de ./paths: prepara env + base sintética ANTES dos imports.
const base = await vi.hoisted(async () => {
  const { mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = await mkdtemp(join(tmpdir(), 'wa-direcionado-'));
  const data = join(tmp, 'data');
  await mkdir(data, { recursive: true });
  await writeFile(join(data, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
    ],
  }));
  await writeFile(join(tmp, 'groups.config.json'), JSON.stringify([
    { id: '120363000000000001@g.us', name: 'Grupo Novo', slug: 'grupo-novo', watch: true },
    { id: '120363000000000002@g.us', name: 'Grupo Desligado', slug: 'grupo-desligado', watch: false },
  ]));
  const msg = (id: string, ts: string, sender: string, senderName: string, fromMe: boolean, text: string) =>
    JSON.stringify({ id, timestamp: ts, group: senderName, groupJid: sender, sender, senderName, fromMe, type: 'text', text, quotedId: null, quotedText: null, quotedSender: null, mediaPath: null });
  const chat = async (slug: string, linhas: string[]) => {
    await mkdir(join(data, slug), { recursive: true });
    await writeFile(join(data, slug, 'messages.jsonl'), linhas.join('\n') + '\n');
  };
  await chat('dm-5511987650001', [
    msg('t-1', '2026-12-12T10:00:00-03:00', '5511987650001@s.whatsapp.net', 'Maria Teste', false, 'oi'),
    msg('t-2', '2026-12-12T10:01:00-03:00', '5511000000000@s.whatsapp.net', 'Você', true, 'olá'),
    msg('t-3', '2026-12-12T10:02:00-03:00', '5511987650001@s.whatsapp.net', 'Mari', false, 'preciso de alinhamento'),
  ]);
  await chat('dm-40000000000001', [
    msg('l-1', '2026-12-12T10:03:00-03:00', '40000000000001@lid', 'M', false, 'ainda aí?'),
  ]);
  await chat('dm-5511987650002', [
    msg('p-1', '2026-12-12T10:04:00-03:00', '5511987650002@s.whatsapp.net', 'Perfil', false, 'oi'),
    msg('p-2', '2026-12-12T10:05:00-03:00', '5511000000000@s.whatsapp.net', 'Você', true, 'olá'),
  ]);
  await chat('grupo-x', [
    msg('g-1', '2026-12-12T11:00:00-03:00', '5511888888888@s.whatsapp.net', 'Ana', false, 'bom dia'),
  ]);
  await writeFile(join(data, 'grupo-x', 'avatar.jpg'), 'fake');
  await mkdir(join(data, 'grupo-novo'), { recursive: true });
  await mkdir(join(data, 'pasta-orfa'), { recursive: true });
  await writeFile(join(data, '.contacts.json'), JSON.stringify({
    version: 1,
    contacts: {
      '40000000000001': { phone: '5511987650001', lid: '40000000000001', name: 'Maria Teste' },
      '5511987650002': { phone: '5511987650002', name: '5511987650002@s.whatsapp.net' },
    },
  }));
  await writeFile(join(data, '.triage.json'), JSON.stringify({ lastSeen: { 'dm-5511987650001': '2026-12-12T10:01:00-03:00' } }));
  process.env.WAC_DATA_DIR = data;
  return { data };
});
void base;

const { listGroups, resumoDoGrupo } = await import('./data');
const { resolverIrmaosDmDireto } = await import('./dm-conversa');

describe('resumoDoGrupo direcionado (etapa 2/O6)', () => {
  it('bate com listGroups para grupo com avatar e DM com não lidas do lastSeen', async () => {
    const lista = await listGroups();
    const porChave = new Map(lista.map((g) => [g.chave ?? g.slug, g]));

    const grupo = await resumoDoGrupo('grupo-x');
    expect(grupo).toMatchObject(porChave.get('grupo-x') as object);
    expect(grupo?.avatarPath).toBe('grupo-x/avatar.jpg');

    const dm = await resumoDoGrupo('dm-5511987650001');
    expect(dm).toMatchObject(porChave.get('dm-5511987650001') as object);
    expect(dm?.name).toBe('Maria Teste');
    expect(dm?.unread).toBe(1); // só a t-3 depois do lastSeen em .triage.json
  });

  it('prefere a agenda ao apelido do perfil também quando a DM usa LID', async () => {
    const lid = await resumoDoGrupo('dm-40000000000001');
    expect(lid).toMatchObject({ name: 'Maria Teste', lastPreview: 'Maria Teste: ainda aí?' });
    expect((await listGroups()).find((g) => g.slug === lid?.slug)).toMatchObject({ name: lid?.name, lastPreview: lid?.lastPreview });
  });

  it('sem nome sincronizado, conserva o nome de perfil e a prévia enviada por você', async () => {
    const dm = await resumoDoGrupo('dm-5511987650002');
    expect(dm).toMatchObject({ name: 'Perfil', lastPreview: 'Você: olá' });
  });

  it('grupo monitorado sem mensagens aparece da config; pasta sem jsonl e sem config é null', async () => {
    const monitorado = await resumoDoGrupo('grupo-novo');
    expect(monitorado).toMatchObject({ slug: 'grupo-novo', name: 'Grupo Novo', messageCount: 0, lastPreview: 'Captura ligada, ainda sem mensagens' });
    expect(monitorado?.capturaDesde).toBeTruthy();
    expect(monitorado?.jid).toBe('120363000000000001@g.us');
    // A lista completa concorda nos dois casos.
    const lista = await listGroups();
    expect(lista.find((g) => g.slug === 'grupo-novo')).toMatchObject({ name: 'Grupo Novo' });
    expect(lista.find((g) => g.slug === 'pasta-orfa')).toBeUndefined();
    expect(await resumoDoGrupo('pasta-orfa')).toBeNull();
    expect(await resumoDoGrupo('grupo-desligado')).toBeNull();
  });

  it('chave desconhecida é null', async () => {
    expect(await resumoDoGrupo('dm-5511000000000')).toBeNull();
    expect(await resumoDoGrupo('nao-existe')).toBeNull();
  });
});

describe('resolverIrmaosDmDireto (etapa 2/O5/O6)', () => {
  it('telefone e LID se acham pelos candidatos do sidecar, com existência direcionada', async () => {
    const esperado = { irmaos: ['dm-5511987650001', 'dm-40000000000001'], canonico: 'dm-5511987650001' };
    expect(await resolverIrmaosDmDireto('dm-40000000000001')).toEqual(esperado);
    expect(await resolverIrmaosDmDireto('dm-5511987650001')).toEqual(esperado);
  });

  it('grupo e LID sem telefone ficam sozinhos, sem varrer a base', async () => {
    expect(await resolverIrmaosDmDireto('grupo-x')).toEqual({ irmaos: ['grupo-x'], canonico: 'grupo-x' });
    expect(await resolverIrmaosDmDireto('dm-99999999999999')).toEqual({
      irmaos: ['dm-99999999999999'],
      canonico: 'dm-99999999999999',
    });
  });
});
