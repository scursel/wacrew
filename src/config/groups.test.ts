import { mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { GroupConfig } from './groups';

describe('GroupConfig — slug estável por jid', () => {
  let path: string;

  beforeEach(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'wac-groups-'));
    path = join(dir, 'groups.config.json');
  });

  it('primeiro sync persiste o slug derivado do nome da época', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk).toEqual([
      { id: '1@g.us', name: 'Acme App 🤝 Contoso', watch: false, slug: 'acme-app-contoso' },
    ]);
  });

  it('rename atualiza o name mas MANTÉM o slug (identidade, não apelido)', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso' }]);
    await cfg.sync([{ id: '1@g.us', name: 'Acme App 🤝 Contoso RENOMEADO' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk[0].name).toBe('Acme App 🤝 Contoso RENOMEADO');
    expect(disk[0].slug).toBe('acme-app-contoso');
    expect(cfg.slugOf('1@g.us')).toBe('acme-app-contoso');
  });

  it('config legado (sem slug) ganha slug do nome que está no arquivo, não do novo', async () => {
    await writeFile(
      path,
      `${JSON.stringify([{ id: '1@g.us', name: 'Nome Antigo', watch: true }], null, 2)}\n`,
    );
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Nome Novo' }]);

    const disk = JSON.parse(await readFile(path, 'utf8'));
    expect(disk[0]).toEqual({ id: '1@g.us', name: 'Nome Novo', watch: true, slug: 'nome-antigo' });
  });

  it('sync preserva watch e slugMap expõe jid→slug', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([
      { id: '1@g.us', name: 'Grupo Um' },
      { id: '2@g.us', name: 'Grupo Dois' },
    ]);
    // liga watch editando o arquivo (como o painel faz) e recarrega
    const disk = JSON.parse(await readFile(path, 'utf8'));
    disk[disk.findIndex((e: { id: string }) => e.id === '1@g.us')].watch = true;
    await writeFile(path, JSON.stringify(disk));
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um Renomeado' }]);

    expect(cfg.isWatched('1@g.us')).toBe(true);
    expect(Object.fromEntries(cfg.slugMap())).toEqual({
      '1@g.us': 'grupo-um',
      '2@g.us': 'grupo-dois',
    });
  });

  it('sync não ressuscita grupo removido do disco pelo painel', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([
      { id: '1@g.us', name: 'Grupo Um' },
      { id: '2@g.us', name: 'Grupo Dois' },
    ]);
    // painel remove o grupo 2 do arquivo
    const disk = JSON.parse(await readFile(path, 'utf8')).filter(
      (e: { id: string }) => e.id !== '2@g.us',
    );
    await writeFile(path, JSON.stringify(disk));
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um' }]);
    const final = JSON.parse(await readFile(path, 'utf8'));
    expect(final.map((e: { id: string }) => e.id)).toEqual(['1@g.us']);
    expect(cfg.slugOf('2@g.us')).toBeUndefined();
  });

  it('sync preserva watch de grupo presente no disco que não veio na lista', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um' }]);
    const disk = JSON.parse(await readFile(path, 'utf8'));
    disk.push({ id: '9@g.us', name: 'Só no disco', watch: true, slug: 'so-no-disco' });
    await writeFile(path, JSON.stringify(disk));
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um' }]);
    expect(cfg.isWatched('9@g.us')).toBe(true);
  });

  it('sync sem arquivo em disco (ENOENT) preserva watch e slug da memória', async () => {
    const cfg = new GroupConfig(path);
    await cfg.load();
    await cfg.sync([{ id: '1@g.us', name: 'Grupo Um' }]);
    const disk = JSON.parse(await readFile(path, 'utf8'));
    const entry = disk.find((e: { id: string }) => e.id === '1@g.us');
    entry.watch = true;
    entry.slug = 'antigo';
    await writeFile(path, JSON.stringify(disk));
    await cfg.load();
    await unlink(path);

    await cfg.sync([{ id: '1@g.us', name: 'Nome Novo' }]);

    expect(cfg.isWatched('1@g.us')).toBe(true);
    expect(cfg.slugOf('1@g.us')).toBe('antigo');
    const final = JSON.parse(await readFile(path, 'utf8'));
    expect(final).toEqual([{ id: '1@g.us', name: 'Nome Novo', watch: true, slug: 'antigo' }]);
  });
});
