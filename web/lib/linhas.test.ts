import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  arquivoDaLinha,
  chaveDe,
  controlUrlDaLinha,
  dataDirDaLinha,
  idDaLinhaPadrao,
  linhaDeChave,
  linhaPrincipalSintetizada,
  linhasAtivas,
  lerLinhas,
  lerLinhasSincrono,
  normalizarChave,
  RegistroLinhas,
  separarChave,
  slugDeChave,
  validarRegistroLinhas,
} from './linhas';

const REGISTRO: RegistroLinhas = {
  versao: 1,
  linhas: [
    {
      id: 'principal',
      rotulo: 'Principal',
      cor: 'accent',
      ultimos4: '1234',
      controlPort: 4310,
      dataDir: '.',
      authDir: '../auth',
      groupsConfig: '../groups.config.json',
      padrao: true,
      ativa: true,
    },
    {
      id: 'oficina',
      rotulo: 'Oficina',
      cor: 'warn',
      ultimos4: '9876',
      controlPort: 4311,
      dataDir: 'linhas/oficina',
      authDir: '../auth/oficina',
      groupsConfig: '../groups-oficina.config.json',
      padrao: false,
      ativa: true,
    },
  ],
};

const registroValido = () => JSON.parse(JSON.stringify(REGISTRO)) as RegistroLinhas;

describe('chave de conversa — round-trip legado e composto', () => {
  it('linha padrão fica com a chave legada, byte a byte', () => {
    expect(chaveDe('principal', 'dm-5511999999999')).toBe('dm-5511999999999');
    expect(chaveDe('principal', 'grupo-da-familia')).toBe('grupo-da-familia');
    expect(linhaDeChave('dm-5511999999999')).toBe('principal');
    expect(slugDeChave('dm-5511999999999')).toBe('dm-5511999999999');
    expect(separarChave('grupo-x')).toEqual({ linha: 'principal', slug: 'grupo-x' });
  });

  it('linha não-principal ganha prefixo e volta pelo separador', () => {
    const chave = chaveDe('oficina', 'dm-5511999999999', REGISTRO);
    expect(chave).toBe('oficina--dm-5511999999999');
    expect(linhaDeChave(chave, REGISTRO)).toBe('oficina');
    expect(slugDeChave(chave, REGISTRO)).toBe('dm-5511999999999');
    expect(separarChave(chave, REGISTRO)).toEqual({ linha: 'oficina', slug: 'dm-5511999999999' });
  });

  it('id de linha com hífen separa no PRIMEIRO --', () => {
    const chave = 'vendas-norte--dm-123';
    expect(linhaDeChave(chave)).toBe('vendas-norte');
    expect(slugDeChave(chave)).toBe('dm-123');
    expect(chaveDe('vendas-norte', 'dm-123')).toBe(chave);
  });

  it('prefixo principal explícito resolve para a principal SEM o prefixo', () => {
    expect(separarChave('principal--dm-123', REGISTRO)).toEqual({ linha: 'principal', slug: 'dm-123' });
    expect(chaveDe(linhaDeChave('principal--dm-123', REGISTRO), slugDeChave('principal--dm-123', REGISTRO), REGISTRO)).toBe('dm-123');
  });

  it('sem registro, prefixo desconhecido com -- ainda separa (heurística); com registro, não', () => {
    expect(linhaDeChave('oficina--dm-1')).toBe('oficina');
    // 'minha' não está cadastrada: com registro é slug legado inteiro.
    expect(separarChave('minha--loja', REGISTRO)).toEqual({ linha: 'principal', slug: 'minha--loja' });
  });

  it('chaveDe recusa id de linha inválido', () => {
    expect(() => chaveDe('Oficina', 'dm-1')).toThrow(/id de linha inválido/);
    expect(() => chaveDe('../fora', 'dm-1')).toThrow(/id de linha inválido/);
    expect(() => chaveDe('', 'dm-1')).toThrow(/id de linha inválido/);
  });

  it('a linha padrão é a do campo padrao, não um id fixo', () => {
    const reg: RegistroLinhas = {
      versao: 1,
      linhas: [
        { ...REGISTRO.linhas[0], id: 'matriz' },
        { ...REGISTRO.linhas[1], padrao: false },
      ],
    };
    expect(idDaLinhaPadrao(reg)).toBe('matriz');
    expect(chaveDe('matriz', 'dm-1', reg)).toBe('dm-1');
    expect(linhaDeChave('dm-1', reg)).toBe('matriz');
  });
});

describe('normalizarChave — a armadilha do slugify', () => {
  it('NÃO destrói a chave composta (oficina--dm-... não vira oficina-dm-...)', () => {
    const entrada = 'oficina--dm-5511999999999';
    expect(normalizarChave(entrada, REGISTRO)).toBe(entrada);
    expect(normalizarChave(entrada)).toBe(entrada); // também sem registro (heurística)
    expect(normalizarChave(entrada, REGISTRO)).not.toBe('oficina-dm-5511999999999');
  });

  it('normaliza maiúsculas dos dois lados, mantendo o separador', () => {
    expect(normalizarChave('OFICINA--DM-5511', REGISTRO)).toBe('oficina--dm-5511');
    expect(normalizarChave('Oficina--Dm-5511')).toBe('oficina--dm-5511');
  });

  it('collapse do prefixo principal explícito para a chave legada', () => {
    expect(normalizarChave('principal--dm-123', REGISTRO)).toBe('dm-123');
  });

  it('nome cru de grupo continua virando slug legado (comportamento atual dos setters)', () => {
    expect(normalizarChave('Acme Corp')).toBe('acme-corp');
    expect(normalizarChave('Açougue do Zé')).toBe('acougue-do-ze');
    // nome cru com -- cujo prefixo NÃO é linha cadastrada: slug legado único
    expect(normalizarChave('Minha--Loja', REGISTRO)).toBe('minha-loja');
  });

  it('slug válido e dm-<tel> são idempotentes', () => {
    expect(normalizarChave('grupo-da-familia')).toBe('grupo-da-familia');
    expect(normalizarChave('dm-5511999999999')).toBe('dm-5511999999999');
    expect(normalizarChave(normalizarChave('OFICINA--DM-5511', REGISTRO), REGISTRO)).toBe('oficina--dm-5511');
  });
});

describe('validarRegistroLinhas', () => {
  it('aceita o registro do desenho e normaliza caminhos', () => {
    const reg = validarRegistroLinhas(registroValido());
    expect(reg.linhas).toHaveLength(2);
    expect(reg.linhas[1].dataDir).toBe('linhas/oficina');
    expect(reg.linhas[0].dataDir).toBe('.');
    expect(linhasAtivas(reg)).toHaveLength(2);
  });

  it('aplica defaults: cor accent, ultimos4 vazio, ativa true', () => {
    const bruto = registroValido();
    delete (bruto.linhas[1] as Partial<RegistroLinhas['linhas'][number]>).cor;
    delete (bruto.linhas[1] as Partial<RegistroLinhas['linhas'][number]>).ultimos4;
    delete (bruto.linhas[1] as Partial<RegistroLinhas['linhas'][number]>).ativa;
    const reg = validarRegistroLinhas(bruto);
    expect(reg.linhas[1].cor).toBe('accent');
    expect(reg.linhas[1].ultimos4).toBe('');
    expect(reg.linhas[1].ativa).toBe(true);
  });

  it.each([
    ['id com maiúscula', (r: RegistroLinhas) => { r.linhas[1].id = 'Oficina'; }, /id .*inválido/],
    ['id com traversal', (r: RegistroLinhas) => { r.linhas[1].id = '../fora'; }, /id .*inválido/],
    ['id longo demais', (r: RegistroLinhas) => { r.linhas[1].id = 'a'.repeat(33); }, /id .*inválido/],
    ['id duplicado', (r: RegistroLinhas) => { r.linhas[1].id = 'principal'; }, /id duplicado/],
    ['porta duplicada', (r: RegistroLinhas) => { r.linhas[1].controlPort = 4310; }, /controlPort duplicada/],
    ['porta fora da faixa', (r: RegistroLinhas) => { r.linhas[1].controlPort = 70000; }, /controlPort/],
    ['porta não inteira', (r: RegistroLinhas) => { r.linhas[1].controlPort = 43.5; }, /controlPort/],
    ['dataDir com ../ fugindo do painel', (r: RegistroLinhas) => { r.linhas[1].dataDir = '../fora'; }, /dataDir/],
    ['dataDir escapando no meio', (r: RegistroLinhas) => { r.linhas[1].dataDir = 'linhas/../../fora'; }, /dataDir/],
    ['dataDir absoluto', (r: RegistroLinhas) => { r.linhas[1].dataDir = '/tmp/fora'; }, /dataDir/],
    ['dataDir duplicado', (r: RegistroLinhas) => { r.linhas[1].dataDir = '.'; }, /dataDir duplicado/],
    ['authDir duplicado', (r: RegistroLinhas) => { r.linhas[1].authDir = '../auth'; }, /authDir duplicado/],
    ['authDir escapando dois níveis', (r: RegistroLinhas) => { r.linhas[1].authDir = '../../etc'; }, /authDir/],
    ['authDir absoluto', (r: RegistroLinhas) => { r.linhas[1].authDir = '/data/auth'; }, /authDir/],
    ['groupsConfig sem .json', (r: RegistroLinhas) => { r.linhas[1].groupsConfig = '../groups.txt'; }, /groupsConfig/],
    ['groupsConfig escapando', (r: RegistroLinhas) => { r.linhas[1].groupsConfig = '../../x.json'; }, /groupsConfig/],
    ['ultimos4 com 3 dígitos', (r: RegistroLinhas) => { r.linhas[1].ultimos4 = '987'; }, /ultimos4/],
    ['ultimos4 com letras', (r: RegistroLinhas) => { r.linhas[1].ultimos4 = 'abcd'; }, /ultimos4/],
    ['sem rótulo', (r: RegistroLinhas) => { r.linhas[1].rotulo = '  '; }, /rotulo/],
    ['nenhuma padrão', (r: RegistroLinhas) => { r.linhas[0].padrao = false; }, /linha padrão/],
    ['duas padrões', (r: RegistroLinhas) => { r.linhas[1].padrao = true; r.linhas[1].dataDir = '.'; }, /linha padrão|dataDir duplicado/],
    ['padrão fora da raiz', (r: RegistroLinhas) => { r.linhas[0].dataDir = 'linhas/principal'; }, /linha padrão precisa de dataDir/],
  ])('rejeita: %s', (_nome, mutar, padrao) => {
    const bruto = registroValido();
    mutar(bruto);
    expect(() => validarRegistroLinhas(bruto)).toThrow(padrao);
  });

  it('rejeita versao errada, linhas vazia e tipos errados', () => {
    expect(() => validarRegistroLinhas({ versao: 2, linhas: [REGISTRO.linhas[0]] })).toThrow(/versao deve ser 1/);
    expect(() => validarRegistroLinhas({ versao: 1, linhas: [] })).toThrow(/não vazio/);
    expect(() => validarRegistroLinhas(null)).toThrow(/registro de linhas inválido/);
    expect(() => validarRegistroLinhas('x')).toThrow(/registro de linhas inválido/);
  });
});

describe('caminhos e URL por linha', () => {
  it('dataDirDaLinha resolve dentro do painel e bloqueia fuga', () => {
    const base = '/tmp/painel-teste';
    expect(dataDirDaLinha(REGISTRO.linhas[0], base)).toBe(base);
    expect(dataDirDaLinha(REGISTRO.linhas[1], base)).toBe(join(base, 'linhas', 'oficina'));
    expect(() => dataDirDaLinha({ ...REGISTRO.linhas[1], dataDir: '../fora' }, base)).toThrow(/foge do DATA_DIR/);
  });

  it('controlUrlDaLinha usa a porta de cada linha e recusa linha desconhecida', () => {
    expect(controlUrlDaLinha('principal', REGISTRO)).toBe('http://127.0.0.1:4310');
    expect(controlUrlDaLinha('oficina', REGISTRO)).toBe('http://127.0.0.1:4311');
    expect(() => controlUrlDaLinha('fantasma', REGISTRO)).toThrow(/linha desconhecida/);
  });

  it('arquivoDaLinha resolve dentro da pasta da linha e recusa separador', () => {
    const base = '/tmp/painel-teste';
    expect(arquivoDaLinha(REGISTRO.linhas[1], '.collector-status.json', base)).toBe(
      join(base, 'linhas', 'oficina', '.collector-status.json'),
    );
    expect(() => arquivoDaLinha(REGISTRO.linhas[1], '../.triage.json', base)).toThrow(/inválido/);
  });
});

describe('lerLinhas — fallback sintetizado e leitura do arquivo', () => {
  let dir = '';

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'linhas-'));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('sem .linhas.json devolve a principal de hoje (1 linha idêntica)', async () => {
    const reg = await lerLinhas(dir);
    expect(reg.versao).toBe(1);
    expect(reg.linhas).toHaveLength(1);
    const [p] = reg.linhas;
    expect(p).toMatchObject({ id: 'principal', dataDir: '.', padrao: true, ativa: true });
    expect(chaveDe(p.id, 'dm-123', reg)).toBe('dm-123');
  });

  it('porta da sintetizada vem de WAC_CONTROL_PORT (como paths.ts hoje)', async () => {
    vi.stubEnv('WAC_CONTROL_PORT', '4321');
    expect(linhaPrincipalSintetizada().controlPort).toBe(4321);
    expect((await lerLinhas(dir)).linhas[0].controlPort).toBe(4321);
  });

  it('lê o registro do arquivo e relê quando ele muda', async () => {
    await writeFile(join(dir, '.linhas.json'), JSON.stringify(REGISTRO));
    expect((await lerLinhas(dir)).linhas).toHaveLength(2);

    const mudado = registroValido();
    mudado.linhas[1].rotulo = 'Oficina Central';
    await writeFile(join(dir, '.linhas.json'), JSON.stringify(mudado));
    expect((await lerLinhas(dir)).linhas[1].rotulo).toBe('Oficina Central');
  });

  it('arquivo presente mas inválido lança erro legível (não finge 1 linha)', async () => {
    await writeFile(join(dir, '.linhas.json'), '{ quebrado');
    await expect(lerLinhas(dir)).rejects.toThrow(/registro de linhas inválido/);

    const duplicado = registroValido();
    duplicado.linhas[1].controlPort = 4310;
    await writeFile(join(dir, '.linhas.json'), JSON.stringify(duplicado));
    await expect(lerLinhas(dir)).rejects.toThrow(/controlPort duplicada/);
  });

  it('lerLinhasSincrono: mesmo contrato (sintetiza sem arquivo, lê e relê com mudança)', async () => {
    expect(lerLinhasSincrono(dir).linhas.map((l) => l.id)).toEqual(['principal']);
    await writeFile(join(dir, '.linhas.json'), JSON.stringify(REGISTRO));
    expect(lerLinhasSincrono(dir).linhas).toHaveLength(2);
    const mudado = registroValido();
    mudado.linhas[1].rotulo = 'Oficina Central';
    await writeFile(join(dir, '.linhas.json'), JSON.stringify(mudado));
    expect(lerLinhasSincrono(dir).linhas[1].rotulo).toBe('Oficina Central');
    await writeFile(join(dir, '.linhas.json'), '{ ruim');
    expect(() => lerLinhasSincrono(dir)).toThrow(/registro de linhas inválido/);
  });
});
