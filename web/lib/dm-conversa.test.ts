import { describe, expect, it, vi } from 'vitest';
import type { Contacts } from './contacts';
import { resolverIrmaosDmDe } from './dm-conversa';

// DATA_DIR sai do import de ./paths: prepara env + registro ANTES dos imports.
const dados = await vi.hoisted(async () => {
  const { mkdir, mkdtemp, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const tmp = await mkdtemp(join(tmpdir(), 'wa-dm-conversa-'));
  const data = join(tmp, 'data');
  await mkdir(data, { recursive: true });
  await writeFile(join(data, '.linhas.json'), JSON.stringify({
    versao: 1,
    linhas: [
      { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
      { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
    ],
  }));
  process.env.WAC_DATA_DIR = data;
  return { data };
});
void dados;

const c: Contacts = {
  names: new Map(),
  ownIds: new Set(),
  teamIds: new Set(),
  phones: new Map([
    ['40000000000001', '5511987650001'],
    ['5511987650001', '5511987650001'],
  ]),
  lids: new Set(['40000000000001', '99999999999999']),
  hasSidecar: true,
};
const existentes = new Set(['dm-5511987650001', 'dm-40000000000001', 'grupo-x']);

describe('resolverIrmaosDmDe', () => {
  it('grupo devolve só o próprio slug como canônico', () => {
    expect(resolverIrmaosDmDe('grupo-x', c, existentes)).toEqual({
      irmaos: ['grupo-x'],
      canonico: 'grupo-x',
    });
  });

  it('DM por LID traz telefone + LID e canônico no telefone', () => {
    expect(resolverIrmaosDmDe('dm-40000000000001', c, existentes)).toEqual({
      irmaos: ['dm-5511987650001', 'dm-40000000000001'],
      canonico: 'dm-5511987650001',
    });
  });

  it('DM por telefone traz irmãos e canônico no telefone', () => {
    expect(resolverIrmaosDmDe('dm-5511987650001', c, existentes)).toEqual({
      irmaos: ['dm-5511987650001', 'dm-40000000000001'],
      canonico: 'dm-5511987650001',
    });
  });

  it('LID sem telefone conhecido fica sozinho', () => {
    expect(resolverIrmaosDmDe('dm-99999999999999', c, existentes)).toEqual({
      irmaos: ['dm-99999999999999'],
      canonico: 'dm-99999999999999',
    });
  });

  it('multi-linha: irmãos da Oficina ficam na Oficina, mesmo com o mesmo slug na padrão', () => {
    const todos = new Set([
      ...existentes,
      'oficina--dm-5511987650001',
      'oficina--dm-40000000000001',
    ]);
    expect(resolverIrmaosDmDe('oficina--dm-40000000000001', c, todos)).toEqual({
      irmaos: ['oficina--dm-5511987650001', 'oficina--dm-40000000000001'],
      canonico: 'oficina--dm-5511987650001',
    });
  });
});
