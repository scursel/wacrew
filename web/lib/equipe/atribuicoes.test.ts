import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';

let tmp: string;
let a: typeof import('./atribuicoes');
beforeAll(async () => { tmp = await mkdtemp(join(tmpdir(), 'atrib-')); process.env.WAC_DATA_DIR = tmp; a = await import('./atribuicoes'); });
afterAll(async () => { await rm(tmp, { recursive: true, force: true }); });

describe('atribuições', () => {
  it('confirma a atribuição perdida uma vez, sem desfazer decisões posteriores', async () => {
    const recuperar = { tipo: 'responder', por: 'ana', inicioEnvio: Date.now() - 1000 } as const;
    const slug = 'recuperar';
    const resultados = await Promise.all([a.registrarComResultado(slug, recuperar), a.registrarComResultado(slug, recuperar)]);
    expect(resultados.filter(r => r.aplicou)).toHaveLength(1);
    expect(await a.lerHistoricoAtribuicoes(slug)).toHaveLength(1);
    for (const evento of [
      { tipo: 'soltar', por: 'ana' },
      { tipo: 'resolver', por: 'bia' },
      { tipo: 'delegar', por: 'bia', para: null, departamento: 'outro' },
    ] as const) {
      await a.registrar(slug, evento);
      expect((await a.registrar(slug, recuperar)).responsavel).toBeNull();
    }
    expect((await a.registrar(slug, { ...recuperar, inicioEnvio: Date.now() + 100 })).responsavel).toBe('ana');
    await a.registrar(slug, { tipo: 'delegar', por: 'ana', para: 'bia' });
    expect((await a.registrar(slug, recuperar)).responsavel).toBe('bia');
  });

  it('um recibo sem acesso ao histórico não se apropria de conversa já gerida', async () => {
    const assumir = { tipo: 'assumir', por: 'ana', soSeNova: true } as const;
    expect((await a.registrar('nova-dm', assumir)).responsavel).toBe('ana');
    await a.registrar('nova-dm', { tipo: 'delegar', por: 'ana', para: null, departamento: 'oficina' });
    expect((await a.registrar('nova-dm', assumir)).responsavel).toBeNull();
  });

  it('a tentativa vazia da IA não impede o primeiro contato, mas qualquer gestão impede', () => {
    const recibo = { tipo: 'assumir', por: 'ana', inicioEnvio: 1, soSeNova: true } as const;
    const base = a.aplicar({}, 'dm', { tipo: 'sugestao', departamento: null }, '2026-01-01T00:00:00Z');
    expect(a.aplicar(base, 'dm', recibo, 'agora').dm).toMatchObject({ responsavel: 'ana', iaTentouEm: '2026-01-01T00:00:00Z' });
    for (const evento of [
      { tipo: 'sugestao', departamento: 'oficina' },
      { tipo: 'departamento', por: 'bia', departamento: null },
      { tipo: 'delegar', por: 'bia', para: null },
      { tipo: 'soltar', por: 'bia' },
      { tipo: 'resolver', por: 'bia' },
    ] as const) {
      const gerida = a.aplicar(base, 'dm', evento, '1970-01-01T00:00:00Z');
      expect(a.aplicar(gerida, 'dm', recibo, 'agora')).toBe(gerida);
    }
  });

  it('assume somente conversa livre e preserva o estado original', () => {
    const vazio = {};
    const ocupado = a.aplicar(vazio, 'x', { tipo: 'responder', por: 'ana' }, 'agora');
    expect(vazio).toEqual({});
    expect(ocupado.x).toMatchObject({ responsavel: 'ana', desde: 'agora' });
    expect(a.aplicar(ocupado, 'x', { tipo: 'responder', por: 'bia' }, 'depois')).toEqual(ocupado);
    expect(a.aplicar(ocupado, 'x', { tipo: 'assumir', por: 'bia' }, 'depois')).toEqual(ocupado);
  });
  it('delega, solta e resolve mantendo o departamento', () => {
    let estado = a.aplicar({}, 'x', { tipo: 'delegar', por: 'ana', para: 'bia' }, 'um');
    expect(estado.x?.responsavel).toBe('bia');
    estado = a.aplicar(estado, 'x', { tipo: 'delegar', por: 'ana', para: null, departamento: 'financeiro' }, 'dois');
    expect(estado.x).toMatchObject({ responsavel: null, desde: null, departamento: 'financeiro', origemDepartamento: 'manual' });
    estado = a.aplicar(estado, 'x', { tipo: 'assumir', por: 'ana' }, 'três');
    for (const tipo of ['soltar', 'resolver'] as const) expect(a.aplicar(estado, 'x', { tipo, por: 'ana' }, 'quatro').x).toMatchObject({ responsavel: null, desde: null, departamento: 'financeiro' });
  });
  it('registra tentativa da IA sem sobrescrever departamento manual', () => {
    const sugestao = a.aplicar({}, 'x', { tipo: 'sugestao', departamento: 'suporte' }, 'agora');
    expect(sugestao.x).toMatchObject({ departamento: 'suporte', origemDepartamento: 'ia', iaTentouEm: 'agora' });
    const manual = a.aplicar({}, 'x', { tipo: 'departamento', por: 'ana', departamento: 'financeiro' }, 'antes');
    expect(a.aplicar(manual, 'x', { tipo: 'sugestao', departamento: 'suporte' }, 'agora').x).toMatchObject({ departamento: 'financeiro', origemDepartamento: 'manual', iaTentouEm: 'agora' });
    expect(a.aplicar({}, 'x', { tipo: 'sugestao', departamento: null }, 'agora').x).toMatchObject({ departamento: null, origemDepartamento: null, iaTentouEm: 'agora' });
  });
  it('a IA troca a própria sugestão num atendimento novo, mas não a escolha manual', () => {
    const daIA = a.aplicar({}, 'x', { tipo: 'sugestao', departamento: 'financeiro' }, 'ontem');
    expect(a.aplicar(daIA, 'x', { tipo: 'sugestao', departamento: 'vendas' }, 'hoje').x).toMatchObject({ departamento: 'vendas', origemDepartamento: 'ia', iaTentouEm: 'hoje' });
    // Assunto novo sem departamento claro: a sugestão antiga, vencida, sai.
    expect(a.aplicar(daIA, 'x', { tipo: 'sugestao', departamento: null }, 'hoje').x).toMatchObject({ departamento: null, origemDepartamento: null });
    const manual = a.aplicar(daIA, 'x', { tipo: 'departamento', por: 'ana', departamento: 'suporte' }, 'hoje');
    expect(a.aplicar(manual, 'x', { tipo: 'sugestao', departamento: null }, 'depois').x).toMatchObject({ departamento: 'suporte', origemDepartamento: 'manual' });
  });
  it('tirar o departamento na mão é escolha manual: a sugestão da IA não preenche de novo', () => {
    const daIA = a.aplicar({}, 'x', { tipo: 'sugestao', departamento: 'financeiro' }, 'ontem');
    const tirou = a.aplicar(daIA, 'x', { tipo: 'departamento', por: 'ana', departamento: null }, 'hoje');
    expect(tirou.x).toMatchObject({ departamento: null, origemDepartamento: 'manual' });
    expect(a.aplicar(tirou, 'x', { tipo: 'sugestao', departamento: 'vendas' }, 'depois').x).toMatchObject({ departamento: null, origemDepartamento: 'manual' });
  });
  it('sugestão guarda até onde a IA leu e resolver marca a hora', () => {
    const daIA = a.aplicar({}, 'x', { tipo: 'sugestao', departamento: 'financeiro', viuAte: 'msg' }, 'agora');
    expect(daIA.x).toMatchObject({ iaTentouEm: 'agora', iaViuAte: 'msg' });
    expect(a.aplicar(daIA, 'x', { tipo: 'resolver', por: 'ana' }, 'depois').x).toMatchObject({ resolvidoEm: 'depois', departamento: 'financeiro' });
    expect(a.aplicar(daIA, 'x', { tipo: 'soltar', por: 'ana' }, 'depois').x.resolvidoEm).toBeUndefined();
  });
  it('reabrir limpa o resolvidoEm sem mexer no departamento (item 6)', () => {
    let estado = a.aplicar({}, 'x', { tipo: 'departamento', por: 'ana', departamento: 'oficina' }, 'antes');
    estado = a.aplicar(estado, 'x', { tipo: 'resolver', por: 'ana' }, 'resolveu');
    expect(estado.x).toMatchObject({ resolvidoEm: 'resolveu', departamento: 'oficina', responsavel: null });
    estado = a.aplicar(estado, 'x', { tipo: 'reabrir', por: 'bia' }, 'reabriu');
    expect(estado.x?.resolvidoEm).toBeUndefined();
    expect(estado.x).toMatchObject({ departamento: 'oficina', responsavel: null });
  });

  it('assumir/responder com responsável vigente é no-op de verdade (F8)', async () => {
    await a.registrar('ocupado', { tipo: 'delegar', por: 'ana', para: 'ana' });
    const linhas = async () => (await readFile(join(tmp, '.equipe', 'atribuicoes.jsonl'), 'utf8')).trim().split('\n')
      .map((l) => JSON.parse(l) as { slug: string }).filter((e) => e.slug === 'ocupado');

    const deOutra = await a.registrarComResultado('ocupado', { tipo: 'assumir', por: 'bia' });
    expect(deOutra.aplicou).toBe(false);
    expect(deOutra.conflito).toBe(true);
    expect(deOutra.atribuicao.responsavel).toBe('ana');

    const minhaMesma = await a.registrarComResultado('ocupado', { tipo: 'responder', por: 'ana' });
    expect(minhaMesma.aplicou).toBe(false);
    expect(minhaMesma.conflito).toBe(false);

    // Sem reescrever o histórico: continua só a delegação que ocupou a conversa.
    expect(await linhas()).toHaveLength(1);
    expect((await a.lerAtribuicoes())['ocupado']?.responsavel).toBe('ana');
  });

  it('round-robin delegado dentro da operação serializada não rouba quem assumiu no meio (F8)', async () => {
    const [assumiu, rr] = await Promise.all([
      a.registrarComResultado('corrida', { tipo: 'assumir', por: 'bia' }),
      a.atribuirRoundRobinSeLivre('corrida', 'ana', 'oficina', ['ana', 'bia']),
    ]);
    expect(assumiu.aplicou).toBe(true);
    expect(rr.aplicou).toBe(false);
    expect(rr.escolhido).toBeNull();
    expect((await a.lerAtribuicoes())['corrida']?.responsavel).toBe('bia');
  });

  it('serializa registros e limpa responsáveis e departamentos', async () => {
    await Promise.all([a.registrar('x', { tipo: 'delegar', por: 'ana', para: 'ana', departamento: 'fin' }), a.registrar('y', { tipo: 'delegar', por: 'bia', para: 'bia', departamento: 'fin' })]);
    const linhasXY = (await readFile(join(tmp, '.equipe', 'atribuicoes.jsonl'), 'utf8')).trim().split('\n')
      .map((l) => JSON.parse(l) as { slug: string }).filter((e) => e.slug === 'x' || e.slug === 'y');
    expect(linhasXY).toHaveLength(2);
    await a.liberarLogin('ana');
    expect((await a.lerAtribuicoes()).x?.responsavel).toBeNull();
    expect((await a.lerAtribuicoes()).y?.responsavel).toBe('bia');
    await a.registrar('z', { tipo: 'sugestao', departamento: 'fin' });
    await a.limparDepartamento('fin');
    expect((await a.lerAtribuicoes()).y).toMatchObject({ departamento: null, origemDepartamento: null });
    // Departamento apagado: a conversa volta a poder ser classificada pela IA.
    expect((await a.lerAtribuicoes()).z?.iaTentouEm).toBeUndefined();
  });

  it('multi-linha: grava sob a chave composta e o evento leva linha/slugPuro/chave', async () => {
    await writeFile(join(tmp, '.linhas.json'), JSON.stringify({
      versao: 1,
      linhas: [
        { id: 'principal', rotulo: 'Principal', cor: 'accent', ultimos4: '', controlPort: 4310, dataDir: '.', authDir: '../auth', groupsConfig: '../groups.config.json', padrao: true, ativa: true },
        { id: 'oficina', rotulo: 'Oficina', cor: 'warn', ultimos4: '', controlPort: 4311, dataDir: 'linhas/oficina', authDir: '../auth/oficina', groupsConfig: '../groups-oficina.config.json', padrao: false, ativa: true },
      ],
    }));
    const r = await a.registrarComResultado('oficina--dm-5511', { tipo: 'assumir', por: 'ana' });
    expect(r.aplicou).toBe(true);
    const estado = await a.lerAtribuicoes();
    expect(Object.keys(estado)).toContain('oficina--dm-5511');
    expect(estado['oficina--dm-5511']?.responsavel).toBe('ana');
    expect(estado['dm-5511']).toBeUndefined();
    const eventos = await a.lerHistoricoAtribuicoes('oficina--dm-5511');
    const ev = eventos.at(-1);
    expect(ev).toMatchObject({ slug: 'oficina--dm-5511', chave: 'oficina--dm-5511', linha: 'oficina', slugPuro: 'dm-5511', tipo: 'assumir' });
    // A principal continua gravando no slug legado.
    await a.registrar('dm-5511', { tipo: 'assumir', por: 'ana' });
    expect((await a.lerAtribuicoes())['dm-5511']?.responsavel).toBe('ana');
  });
});
