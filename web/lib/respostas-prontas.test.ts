import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  adicionarRespostas,
  deleteRespostaPronta,
  filtrarVisiveis,
  interpolarResposta,
  readRespostasProntas,
  upsertRespostaPronta,
  visivelParaDepartamentos,
} from './respostas-prontas';
import { ETIQUETAS_SERVICO, PACK_AUTOCENTER, planejarSemadura } from './respostas-prontas-pack';

let dir: string;
let file: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'wac-rp-'));
  file = join(dir, '.respostas-prontas.json');
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('respostas-prontas', () => {
  it('CRUD: cria, lista ordenado, atualiza, impede atalho duplicado e remove', async () => {
    expect(await readRespostasProntas(file)).toEqual([]);

    const created = await upsertRespostaPronta(
      { atalho: '/Boas-Vindas', titulo: 'Saudação', texto: 'Olá {{nome}}!' },
      file,
    );
    expect(created).toHaveLength(1);
    expect(created[0]?.atalho).toBe('boas-vindas');

    await expect(
      upsertRespostaPronta({ atalho: 'boas-vindas', titulo: 'Outra', texto: 'Oi' }, file),
    ).rejects.toThrow(/já existe/);

    const id = created[0]!.id;
    const updated = await upsertRespostaPronta(
      { id, atalho: 'oi', titulo: 'Saudação 2', texto: 'Oi {{nome}}, aqui é {{atendente}}' },
      file,
    );
    expect(updated[0]?.atalho).toBe('oi');

    const afterDelete = await deleteRespostaPronta(id, file);
    expect(afterDelete).toEqual([]);
  });

  it('interpolarResposta substitui {{nome}}, {{atendente}} e {{departamento}}', () => {
    const out = interpolarResposta(
      'Olá {{NOME}}, aqui é {{atendente}} de {{ departamento }}.',
      { nome: 'Maria', atendente: 'João', departamento: 'Oficina' },
    );
    expect(out).toBe('Olá Maria, aqui é João de Oficina.');
  });

  it('interpola as variáveis do veículo quando presentes e esvazia quando ausentes', () => {
    const texto = 'Veículo: {{veiculo}}\nPlaca: {{placa}}\nPneu: {{medida_pneu}}\nPróxima revisão: {{proxima_revisao}}';
    expect(
      interpolarResposta(texto, {
        veiculo: 'Civic',
        placa: 'ABC1D23',
        medida_pneu: '205/55 R16',
        proxima_revisao: 'revisão em 12/12/2026',
      }),
    ).toBe('Veículo: Civic\nPlaca: ABC1D23\nPneu: 205/55 R16\nPróxima revisão: revisão em 12/12/2026');
    expect(interpolarResposta('Veículo: {{veiculo}}.', {})).toBe('Veículo: .');
  });

  it('upsert guarda departamentoId e mantém o existente quando omitido na edição', async () => {
    const created = await upsertRespostaPronta(
      { atalho: 'pneu', titulo: 'Pneu', texto: 'Oi', departamentoId: 'vendas' },
      file,
    );
    expect(created[0]?.departamentoId).toBe('vendas');
    const id = created[0]!.id;
    const edited = await upsertRespostaPronta({ id, atalho: 'pneu', titulo: 'Pneu 2', texto: 'Oi de novo' }, file);
    expect(edited[0]?.departamentoId).toBe('vendas');
    const cleared = await upsertRespostaPronta(
      { id, atalho: 'pneu', titulo: 'Pneu 3', texto: 'Oi', departamentoId: null },
      file,
    );
    expect(cleared[0]?.departamentoId).toBeNull();
  });

  it('visibilidade: item sem departamento é de todos; com, só do departamento', () => {
    const livre = { id: '1', atalho: 'a', titulo: 'A', texto: 'x' };
    const deVendas = { id: '2', atalho: 'b', titulo: 'B', texto: 'y', departamentoId: 'vendas' };
    expect(visivelParaDepartamentos(livre, [])).toBe(true);
    expect(visivelParaDepartamentos(deVendas, ['oficina'])).toBe(false);
    expect(filtrarVisiveis([livre, deVendas], ['vendas'])).toEqual([livre, deVendas]);
    expect(filtrarVisiveis([livre, deVendas], ['oficina'])).toEqual([livre]);
  });
});

describe('pack autocenter', () => {
  const deptos = [
    { id: 'dep-recepcao', nome: 'Recepção' },
    { id: 'dep-vendas', nome: 'Vendas' },
    { id: 'dep-oficina', nome: 'Oficina' },
    { id: 'dep-financeiro', nome: 'Financeiro' },
  ];
  let seq = 0;
  const gerarId = () => `id-${++seq}`;

  it('planeja a semeadura resolvendo departamento pelo nome e marcando o pack', () => {
    seq = 0;
    const { inserir, semDepartamento } = planejarSemadura([], deptos, gerarId);
    expect(inserir).toHaveLength(PACK_AUTOCENTER.length);
    expect(semDepartamento).toBe(0);
    expect(inserir.every((i) => i.packOrigem === 'autocenter')).toBe(true);
    const bomDia = inserir.find((i) => i.atalho === 'bom-dia');
    expect(bomDia?.departamentoId).toBe('dep-recepcao');
    const pag = inserir.find((i) => i.atalho === 'pagamento');
    expect(pag?.departamentoId).toBe('dep-financeiro');
  });

  it('sem o departamento cadastrado, o item entra visível a todos e é contado', () => {
    seq = 0;
    const { inserir, semDepartamento } = planejarSemadura([], deptos.slice(0, 1), gerarId);
    const deVendas = inserir.filter((i) => i.atalho === 'preco-pneu');
    expect(deVendas).toHaveLength(1);
    expect(deVendas.every((i) => i.departamentoId === null)).toBe(true);
    expect(semDepartamento).toBeGreaterThan(0);
  });

  it('pack não afirma horário, montagem inclusa nem pagamento fixos; saudação sem {{nome}}', () => {
    const todos = PACK_AUTOCENTER.map((i) => i.texto).join('\n');
    expect(todos).not.toMatch(/8h|18h|segunda a sábado/i);
    expect(todos).not.toContain('montagem e balanceamento inclusos');
    expect(todos.toLocaleLowerCase('pt-BR')).not.toContain('aceitamos pix');
    expect(PACK_AUTOCENTER.find((i) => i.atalho === 'bom-dia')?.texto).not.toContain('{{nome}}');
    expect(PACK_AUTOCENTER.find((i) => i.atalho === 'status-carro')?.texto).not.toContain('{{nome}}');
  });

  it('semear duas vezes é idempotente (atalho existente é pulado, nunca sobrescrito)', async () => {
    seq = 0;
    const { inserir } = planejarSemadura([], deptos, gerarId);
    const primeira = await adicionarRespostas(inserir, file);
    expect(primeira).toHaveLength(PACK_AUTOCENTER.length);
    expect(primeira.length).toBeGreaterThanOrEqual(12);

    const segundaPlanejamento = planejarSemadura(primeira, deptos, gerarId);
    expect(segundaPlanejamento.inserir).toEqual([]);
    const segunda = await adicionarRespostas(segundaPlanejamento.inserir, file);
    expect(segunda).toHaveLength(primeira.length);

    // Edição do dono num atalho do pack não é tocada pela nova semeadura.
    const editado = primeira.find((i) => i.atalho === 'bom-dia')!;
    await upsertRespostaPronta({ id: editado.id, atalho: 'bom-dia', titulo: 'Meu texto', texto: 'Não troca' }, file);
    seq = 100;
    const terceiro = planejarSemadura(await readRespostasProntas(file), deptos, gerarId);
    expect(terceiro.inserir).toEqual([]);
  });

  it('etiquetas de serviço são as 10 do pack, sem acento', () => {
    expect(ETIQUETAS_SERVICO).toEqual([
      'pneu',
      'alinhamento',
      'balanceamento',
      'freios',
      'suspensao',
      'oleo-revisao',
      'peca-orcamento',
      'status-os',
      'financeiro',
      'pos-venda',
    ]);
  });
});
