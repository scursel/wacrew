import { describe, expect, it } from 'vitest';
import {
  agruparReacoes,
  autoria,
  blocosDaConversa,
  type ConversaFila,
  continuaSequencia,
  desdeQuando,
  dividirPrevia,
  type EsperaFila,
  horaCurta,
  ligarEntregas,
  midiaDaConversa,
  podeAssumirConversa,
  vistaSalva,
  rotuloDosBaloes,
  montarFila,
  extensaoDoAudio,
  pessoasDaConversa,
  quandoCurto,
  rotuloDia,
  rotuloEstadoIa,
  ultimoGroupJid,
} from './caixa';

const conversa = (slug: string, extra: Partial<ConversaFila> = {}): ConversaFila => ({
  slug,
  nome: slug,
  avatarPath: null,
  previa: null,
  ultimaEm: null,
  naoLidas: 0,
  fixada: false,
  silenciada: false,
  arquivada: false,
  etiquetas: [],
  departamento: null,
  departamentoNome: null,
  departamentoSugerido: false,
  responsavel: null,
  responsavelNome: null,
  ...extra,
});

const espera = (slug: string, desde: string, extra: Partial<EsperaFila> = {}): EsperaFila => ({
  slug,
  nome: slug,
  motivo: 'client-waiting',
  de: 'Carla',
  previa: 'oi',
  desde,
  ...extra,
});

describe('montarFila', () => {
  const conversas = [
    conversa('norte', { nome: 'Norte Logística', etiquetas: ['Bug'], naoLidas: 3, previa: 'Carla: relatório zerado' }),
    conversa('ebano', { nome: 'Clínica Ébano', etiquetas: ['Contrato'] }),
    conversa('lume', { nome: 'Lume Odonto', previa: 'Você: Já ajustei o horário' }),
    conversa('mare', { nome: 'Maré Surf School' }),
    conversa('fixa', { nome: 'Fixa', fixada: true }),
    conversa('velha', { nome: 'Velha', arquivada: true }),
    conversa('solta', { nome: 'Solta' }),
  ];
  const esperando = [
    espera('norte', '2026-10-06T10:00:00Z', { nome: 'Norte Logística' }),
    espera('ebano', '2026-10-07T09:00:00Z', { motivo: 'mentioned', de: 'Dr. Paulo', previa: 'E o lembrete?' }),
    espera('lume', '2026-10-07T09:30:00Z'),
  ];
  const entregas = [
    { ticket: 't1', slug: 'lume', estado: 'entregando', enviados: 0, total: 2, entregarEm: '2026-10-07T09:40:00Z' },
  ];
  const aguardandoOk = [{ slug: 'mare', n: 4, texto: 'Rascunho pronto', desde: '2026-10-07T08:00:00Z' }];

  it('Esperando mostra só quem espera e não está com a IA, mais antigo primeiro', () => {
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'esperando' });
    expect(f.secoes.map((s) => s.id)).toEqual(['esperando']);
    expect(f.secoes[0]?.linhas.map((l) => l.slug)).toEqual(['norte', 'ebano']);
    expect(f.contagens).toEqual({ esperando: 2, ia: 2, fila: 2, minhas: 0 });
    expect(f.abertas).toBe(4);
  });

  it('linha de espera traz etiqueta, menção, prévia e não lidas da conversa', () => {
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'esperando' });
    const [norte, ebano] = f.secoes[0]?.linhas ?? [];
    expect(norte).toMatchObject({ nome: 'Norte Logística', etiqueta: 'Bug', mencao: false, naoLidas: 3 });
    expect(norte?.esperaDesde).toBe('2026-10-06T10:00:00Z');
    expect(norte?.previa).toEqual({ de: 'Carla', texto: 'oi' });
    expect(ebano).toMatchObject({ mencao: true, etiqueta: 'Contrato' });
  });

  it('filtro aceita placa parcial (formatada ou não) e a linha traz a placa principal formatada', () => {
    const comPlaca = [
      ...conversas,
      conversa('dm-carlos', { nome: 'Carlos', placas: ['ABC1D23'] }),
    ];
    const f = montarFila(
      { esperando: [], conversas: comPlaca, entregas: [], aguardandoOk: [] },
      { vista: 'todas', filtro: 'abc-1d' },
    );
    const todas = f.secoes.flatMap((s) => s.linhas);
    expect(todas.map((l) => l.slug)).toEqual(['dm-carlos']);
    expect(todas[0]?.placaPrincipal).toBe('ABC1D23');

    // Mesma placa nas duas grafias: antiga guardada, consulta Mercosul.
    const comAntiga = [{ ...conversa('dm-carlos', { nome: 'Carlos' }), placas: ['ABC1234'] }];
    const f2 = montarFila(
      { esperando: [], conversas: comAntiga, entregas: [], aguardandoOk: [] },
      { vista: 'todas', filtro: 'ABC1C34' },
    );
    expect(f2.secoes.flatMap((s) => s.linhas).map((l) => l.slug)).toEqual(['dm-carlos']);
  });

  it('SLA: linha com espera no departamento com meta ganha nível, % e meta', () => {
    const comDept = [conversa('norte', { nome: 'Norte', departamento: 'oficina' })];
    const esp = [espera('norte', '2026-10-07T09:00:00Z', { nome: 'Norte' })];
    const f = montarFila(
      { esperando: esp, conversas: comDept, entregas: [], aguardandoOk: [] },
      { vista: 'esperando', agoraMs: Date.parse('2026-10-07T11:20:00Z'), slaMetas: { oficina: 100 } },
    );
    const linha = f.secoes[0]?.linhas[0];
    expect(linha).toMatchObject({ slaNivel: 'estourada', slaPct: 140, slaMetaMin: 100 });
    // Sem meta para o departamento, nada de SLA na linha.
    const f2 = montarFila(
      { esperando: esp, conversas: comDept, entregas: [], aguardandoOk: [] },
      { vista: 'esperando', agoraMs: Date.parse('2026-10-07T11:20:00Z'), slaMetas: { vendas: 100 } },
    );
    expect(f2.secoes[0]?.linhas[0]?.slaNivel).toBeUndefined();
  });

  it('Com a IA junta entregas vivas e perguntas esperando o OK', () => {
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'ia' });
    expect(f.secoes.map((s) => s.id)).toEqual(['ia']);
    const [lume, mare] = f.secoes[0]?.linhas ?? [];
    expect(lume?.ia).toEqual({ tipo: 'entregando', atual: 1, total: 2, enviados: 0 });
    expect(lume?.previa).toEqual({ de: 'Você', texto: 'Já ajustei o horário' });
    expect(mare?.ia).toEqual({ tipo: 'ok', n: 4 });
    expect(mare?.previa).toEqual({ de: 'IA', texto: 'Rascunho pronto' });
  });

  it('Todas separa as diretas dos grupos, inclusive fixadas, arquivadas, espera sem histórico e busca', () => {
    const entrada = {
      conversas: [
        conversa('dm-1', { fixada: true }), conversa('dm-2', { arquivada: true }),
        conversa('dm-3', { naoLidas: 2 }), conversa('dm-4'),
        conversa('grupo-x', { fixada: true }), conversa('grupo-y', { arquivada: true }),
      ],
      esperando: [espera('dm-5', '2026-10-12T12:00:00Z'), espera('grupo-z', '2026-10-12T12:00:00Z')],
      entregas: [], aguardandoOk: [],
    };
    const todas = montarFila(entrada, { vista: 'todas' });
    expect(todas.ordem).toEqual(['dm-1', 'dm-5', 'dm-3', 'dm-4', 'dm-2']);
    expect(todas.secoes.map((s) => s.total)).toEqual([1, 3, 1]);
    expect(montarFila(entrada, { vista: 'todas', tipo: 'todos' }).ordem).toEqual(todas.ordem);
    expect(montarFila(entrada, { vista: 'todas', filtro: 'grupo' }).ordem).toEqual([]);
    expect(montarFila(entrada, { vista: 'todas', tipo: 'grupo' }).ordem).toEqual(['grupo-x', 'grupo-z', 'grupo-y']);
    expect(montarFila(entrada, { vista: 'fila' }).ordem).toContain('grupo-z');
  });

  it('o filtro Grupos mostra cada grupo uma vez, inclusive os arquivados no fim', () => {
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'todas', tipo: 'grupo' });
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([
      ['fixadas', ['fixa']],
      ['conversas', ['norte', 'ebano', 'lume', 'mare', 'solta']],
      ['arquivadas', ['velha']],
    ]);
    expect(f.secoes.at(-1)).toMatchObject({ recolhida: false, total: 1 });
    expect(f.ordem).toEqual(['fixa', 'norte', 'ebano', 'lume', 'mare', 'solta', 'velha']);
  });

  it('Todas mantém a leitura independente da fila, do responsável e do estado do atendimento', () => {
    const desde = '2026-10-12T09:00:00Z';
    const f = montarFila({
      conversas: [
        conversa('dm-lida'), conversa('dm-marcada', { markedUnread: true }),
        conversa('dm-livre'), conversa('dm-atribuida', { responsavel: 'ana', naoLidas: 3 }),
        conversa('dm-resolvida', { status: 'resolvida' }), conversa('dm-adiada', { status: 'adiada' }),
      ],
      esperando: [espera('dm-livre', desde), espera('dm-atribuida', desde), espera('dm-extra', desde, { temNova: true })],
      entregas: [], aguardandoOk: [],
    }, { vista: 'todas' });
    const linhas = f.secoes.flatMap((s) => s.linhas);
    expect(new Set(f.ordem).size).toBe(7);
    expect(linhas).toHaveLength(7);
    expect(linhas).toEqual(expect.arrayContaining([
      expect.objectContaining({ slug: 'dm-lida', naoLidas: 0 }),
      expect.objectContaining({ slug: 'dm-marcada', naoLidas: 1 }),
      expect.objectContaining({ slug: 'dm-livre', naoLidas: 0, atendimento: 'fila' }),
      expect.objectContaining({ slug: 'dm-extra', naoLidas: 1, atendimento: 'fila' }),
      expect.objectContaining({ slug: 'dm-atribuida', naoLidas: 3, atendimento: 'esperando' }),
      expect.objectContaining({ slug: 'dm-resolvida', atendimento: 'resolvida' }),
      expect.objectContaining({ slug: 'dm-adiada', atendimento: 'adiada' }),
    ]));
  });

  it('Todas ordena pela última mensagem e mostra a espera e a IA na própria linha', () => {
    const agoraMs = Date.parse('2026-10-12T12:00:00Z');
    const f = montarFila(
      {
        esperando: [espera('dm-a', '2026-10-12T09:00:00Z'), espera('dm-c', '2026-09-01T11:00:00Z')],
        conversas: [
          conversa('dm-a', { ultimaEm: '2026-10-12T09:00:00Z' }),
          conversa('dm-b', { ultimaEm: '2026-10-12T11:00:00Z' }),
          conversa('dm-c', { ultimaEm: '2026-09-01T11:00:00Z' }),
          conversa('dm-sem-data'),
          conversa('dm-f', { ultimaEm: '2026-10-01T11:00:00Z', fixada: true }),
          conversa('dm-arq', { ultimaEm: '2026-10-12T11:30:00Z', arquivada: true }),
        ],
        entregas: [{ ticket: 't', slug: 'dm-b', estado: 'entregando', enviados: 0, total: 2, entregarEm: '2026-10-12T11:10:00Z' }],
        aguardandoOk: [],
      },
      { vista: 'todas', agoraMs },
    );
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([
      ['fixadas', ['dm-f']],
      ['conversas', ['dm-b', 'dm-a', 'dm-c', 'dm-sem-data']],
      ['arquivadas', ['dm-arq']],
    ]);
    const [b, a, c] = f.secoes[1]?.linhas ?? [];
    expect(b?.ia).toMatchObject({ tipo: 'entregando' });
    expect(b?.atendimento).toBeUndefined();
    expect(a?.esperaDesde).toBe('2026-10-12T09:00:00Z');
    // Em Todas a espera parada também aparece, no lugar dela na linha do tempo.
    expect(c?.esperaDesde).toBe('2026-09-01T11:00:00Z');
    expect(c?.atendimento).toBe('parada');
  });

  it('espera parada há mais de 7 dias vai para uma seção recolhida no fim e sai das contagens', () => {
    const agoraMs = Date.parse('2026-10-12T12:00:00Z');
    const esp = [
      espera('antiga', '2026-09-15T10:00:00Z'),
      espera('media', '2026-10-01T10:00:00Z'),
      espera('nova', '2026-10-11T10:00:00Z'),
      espera('ontem', '2026-10-10T10:00:00Z'),
    ];
    const entrada = { esperando: esp, conversas: esp.map((e) => conversa(e.slug)), entregas: [], aguardandoOk: [] };
    const f = montarFila(entrada, { vista: 'esperando', agoraMs });
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([
      ['esperando', ['ontem', 'nova']],
      ['paradas', []],
    ]);
    expect(f.secoes[1]).toMatchObject({ recolhida: true, total: 2, titulo: 'Paradas há mais de 7 dias' });
    expect(f.contagens.esperando).toBe(2);
    expect(f.abertas).toBe(2);
    // Aberta, a menos parada vem primeiro.
    const aberta = montarFila(entrada, { vista: 'esperando', agoraMs, paradasAbertas: true });
    expect(aberta.secoes[1]?.linhas.map((l) => l.slug)).toEqual(['media', 'antiga']);
    expect(aberta.ordem).toEqual(['ontem', 'nova', 'media', 'antiga']);
    // Filtro procura nas paradas também.
    expect(montarFila(entrada, { vista: 'esperando', agoraMs, filtro: 'antig' }).ordem).toEqual(['antiga']);
  });

  it('arquivadas podem ser recolhidas e reabertas no filtro Grupos', () => {
    const fechada = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'todas', tipo: 'grupo', arquivadasAbertas: false });
    expect(fechada.secoes.at(-1)).toMatchObject({ recolhida: true, total: 1, linhas: [] });
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'todas', tipo: 'grupo', arquivadasAbertas: true });
    expect(f.secoes.at(-1)).toMatchObject({ recolhida: false, linhas: [expect.objectContaining({ slug: 'velha' })] });
    expect(f.ordem.at(-1)).toBe('velha');
  });

  it('filtro casa nome ou etiqueta sem acento nem caixa, e abre as arquivadas', () => {
    const porNome = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'todas', tipo: 'grupo', filtro: 'clinica' });
    expect(porNome.ordem).toEqual(['ebano']);
    const porEtiqueta = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'esperando', filtro: 'BUG' });
    expect(porEtiqueta.ordem).toEqual(['norte']);
    const arquivada = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'todas', tipo: 'grupo', filtro: 'velh' });
    expect(arquivada.secoes.map((s) => s.id)).toEqual(['arquivadas']);
    expect(arquivada.ordem).toEqual(['velha']);
  });

  it('contagens não dependem do filtro', () => {
    const f = montarFila({ esperando, conversas, entregas, aguardandoOk }, { vista: 'esperando', filtro: 'nada disso' });
    expect(f.contagens).toEqual({ esperando: 2, ia: 2, fila: 2, minhas: 0 });
    expect(f.secoes[0]?.linhas).toEqual([]);
  });

  it('a prévia de quem espera não corta o texto no primeiro dois-pontos, só tira os colchetes da mídia', () => {
    const f = montarFila(
      {
        esperando: [
          espera('x', '2026-10-07T09:00:00Z', { previa: 'Obs: o boleto venceu' }),
          espera('y', '2026-10-07T09:30:00Z', { previa: '[áudio]' }),
        ],
        conversas: [conversa('x'), conversa('y')],
        entregas: [],
        aguardandoOk: [],
      },
      { vista: 'esperando' },
    );
    expect(f.secoes[0]?.linhas.map((l) => l.previa)).toEqual([
      { de: 'Carla', texto: 'Obs: o boleto venceu' },
      { de: 'Carla', texto: 'áudio' },
    ]);
  });

  it('espera de chat fora da lista usa o nome que veio com ela', () => {
    const f = montarFila(
      { esperando: [espera('dm-1', '2026-10-07T09:00:00Z', { nome: 'Lia' })], conversas: [], entregas: [], aguardandoOk: [] },
      { vista: 'esperando' },
    );
    expect(f.secoes[0]?.linhas[0]).toMatchObject({ slug: 'dm-1', nome: 'Lia', tipo: 'dm' });
  });

  it('entrega agendada mostra a hora de Brasília e vem depois das que estão saindo', () => {
    const f = montarFila(
      {
        esperando: [],
        conversas: [conversa('a'), conversa('b')],
        entregas: [
          { ticket: 'x', slug: 'a', estado: 'agendado', enviados: 0, total: 1, entregarEm: '2026-10-07T18:40:00Z' },
          { ticket: 'y', slug: 'b', estado: 'entregando', enviados: 1, total: 3, entregarEm: '2026-10-07T18:00:00Z' },
        ],
        aguardandoOk: [],
      },
      { vista: 'ia' },
    );
    expect(f.secoes[0]?.linhas.map((l) => [l.slug, l.ia])).toEqual([
      ['b', { tipo: 'entregando', atual: 2, total: 3, enviados: 1 }],
      ['a', { tipo: 'agendado', hora: '15:40' }],
    ]);
  });

  it('cliente que escreve depois da pergunta da triagem continua em Esperando, com a marca do OK', () => {
    const f = montarFila(
      {
        esperando: [espera('mare', '2026-10-07T10:00:00Z')],
        conversas: [conversa('mare')],
        entregas: [],
        aguardandoOk: [{ slug: 'mare', n: 4, texto: 'Rascunho', desde: '2026-10-07T08:00:00Z' }],
      },
      { vista: 'esperando', agoraMs: Date.parse('2026-10-07T12:00:00Z') },
    );
    expect(f.contagens).toEqual({ esperando: 1, ia: 0, fila: 1, minhas: 0 });
    expect(f.secoes[0]?.linhas[0]).toMatchObject({ slug: 'mare', esperaDesde: '2026-10-07T10:00:00Z', aguardaOk: 4, ia: null });
    expect(f.abertas).toBe(1);
  });

  it('só a entrega viva tira o chat de Esperando; pergunta mais nova que a espera fica nos dois, sem repetir em Todas', () => {
    const entrada = {
      esperando: [espera('dm-a', '2026-10-07T10:00:00Z'), espera('dm-b', '2026-10-07T10:00:00Z')],
      conversas: [conversa('dm-a'), conversa('dm-b')],
      entregas: [{ ticket: 't', slug: 'dm-a', estado: 'entregando', enviados: 0, total: 1, entregarEm: '2026-10-07T10:05:00Z' }],
      aguardandoOk: [{ slug: 'dm-b', n: 7, texto: 'Fecha sexta?', desde: '2026-10-07T11:00:00Z' }],
    };
    const agoraMs = Date.parse('2026-10-07T12:00:00Z');
    const esperando = montarFila(entrada, { vista: 'esperando', agoraMs });
    expect(esperando.secoes[0]?.linhas.map((l) => [l.slug, l.aguardaOk])).toEqual([['dm-b', 7]]);
    const ia = montarFila(entrada, { vista: 'ia', agoraMs });
    expect(ia.secoes[0]?.linhas.map((l) => l.slug)).toEqual(['dm-a', 'dm-b']);
    expect(ia.contagens).toEqual({ esperando: 1, ia: 2, fila: 1, minhas: 0 });
    expect(ia.abertas).toBe(2);
    const todas = montarFila(entrada, { vista: 'todas', agoraMs });
    expect(todas.ordem).toEqual(['dm-a', 'dm-b']);
  });

  it('pergunta antiga demais não prende a conversa em Com a IA', () => {
    const f = montarFila(
      { esperando: [espera('mare', '2026-10-07T09:00:00Z')], conversas: [conversa('mare')], entregas: [], aguardandoOk: [{ slug: 'mare', n: 1, texto: 'x', desde: '2026-09-01T00:00:00Z' }] },
      { vista: 'esperando', agoraMs: Date.parse('2026-10-07T12:00:00Z') },
    );
    expect(f.contagens).toEqual({ esperando: 1, ia: 0, fila: 1, minhas: 0 });
  });

  // ── Vistas Fila, Departamento e Minhas ─────────────────────────────────

  it('Fila mostra só as esperas sem responsável; quem já tem dono sai, e a parada sem dono continua recolhida', () => {
    const agoraMs = Date.parse('2026-10-12T12:00:00Z');
    const esp = [
      espera('livre', '2026-10-11T10:00:00Z'),
      espera('ana', '2026-10-10T10:00:00Z'),
      espera('parada-livre', '2026-09-01T10:00:00Z'),
    ];
    const entrada = {
      esperando: esp,
      conversas: [
        conversa('livre'),
        conversa('ana', { responsavel: 'ana', responsavelNome: 'Ana' }),
        conversa('parada-livre'),
      ],
      entregas: [],
      aguardandoOk: [],
    };
    const f = montarFila(entrada, { vista: 'fila', agoraMs });
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([
      ['esperando', ['livre']],
      ['paradas', []],
    ]);
    expect(f.ordem).toEqual(['livre']);
    expect(montarFila(entrada, { vista: 'fila', agoraMs, paradasAbertas: true }).ordem).toEqual(['livre', 'parada-livre']);
  });

  it('Minhas mostra só as conversas de quem está olhando, com a espera na linha, pela última mensagem', () => {
    const entrada = {
      esperando: [espera('a2', '2026-10-12T09:00:00Z')],
      conversas: [
        conversa('a1', { ultimaEm: '2026-10-10T09:00:00Z', responsavel: 'ana', responsavelNome: 'Ana' }),
        conversa('a2', { ultimaEm: '2026-10-12T09:00:00Z', responsavel: 'ana', responsavelNome: 'Ana' }),
        conversa('b1', { ultimaEm: '2026-10-11T09:00:00Z', responsavel: 'bia', responsavelNome: 'Bia' }),
        conversa('livre', { ultimaEm: '2026-10-12T10:00:00Z' }),
      ],
      entregas: [],
      aguardandoOk: [],
    };
    const f = montarFila(entrada, { vista: 'minhas', eu: 'ana' });
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([['conversas', ['a2', 'a1']]]);
    expect(f.secoes[0]?.linhas[0]).toMatchObject({ slug: 'a2', esperaDesde: '2026-10-12T09:00:00Z', responsavel: 'ana' });
    expect(f.secoes[0]?.linhas[1]?.esperaDesde).toBeNull();
    expect(montarFila(entrada, { vista: 'minhas' }).ordem).toEqual([]);
    expect(montarFila(entrada, { vista: 'minhas', eu: '@dono' }).ordem).toEqual([]);
  });

  it('Departamento mostra as conversas dos departamentos da pessoa; com o seletor, só o escolhido', () => {
    const entrada = {
      esperando: [],
      conversas: [
        conversa('s1', { ultimaEm: '2026-10-12T09:00:00Z', departamento: 'suporte', departamentoNome: 'Suporte' }),
        conversa('f1', { ultimaEm: '2026-10-12T10:00:00Z', departamento: 'financeiro', departamentoNome: 'Financeiro' }),
        conversa('s2', { ultimaEm: '2026-10-11T09:00:00Z', departamento: 'suporte', departamentoNome: 'Suporte' }),
        conversa('sem'),
      ],
      entregas: [],
      aguardandoOk: [],
      meusDepartamentos: ['suporte'],
    };
    expect(montarFila(entrada, { vista: 'departamento' }).ordem).toEqual(['s1', 's2']);
    expect(montarFila(entrada, { vista: 'departamento', departamento: 'financeiro' }).ordem).toEqual(['f1']);
    // Quem não está em nenhum departamento não vê nada nessa vista (o dono escolhe pelo seletor).
    expect(montarFila({ ...entrada, meusDepartamentos: [] }, { vista: 'departamento' }).ordem).toEqual([]);
  });

  it('Departamento e Minhas preservam a ordem e as arquivadas recolhidas', () => {
    const entrada = {
      esperando: [],
      conversas: [
        conversa('fixa', { fixada: true, responsavel: 'ana', ultimaEm: '2026-10-01T09:00:00Z' }),
        conversa('nova', { responsavel: 'ana', ultimaEm: '2026-10-12T09:00:00Z' }),
        conversa('velha', { arquivada: true, responsavel: 'ana', ultimaEm: '2026-10-02T09:00:00Z' }),
      ],
      entregas: [],
      aguardandoOk: [],
    };
    const f = montarFila(entrada, { vista: 'minhas', eu: 'ana' });
    expect(f.secoes.map((s) => [s.id, s.linhas.map((l) => l.slug)])).toEqual([
      ['fixadas', ['fixa']],
      ['conversas', ['nova']],
      ['arquivadas', []],
    ]);
    expect(f.secoes.at(-1)).toMatchObject({ recolhida: true, total: 1 });
  });

  it('conversa resolvida (sem dono, sem espera) não está na Fila; quando o cliente volta a escrever, entra e mantém o departamento', () => {
    const agoraMs = Date.parse('2026-10-12T12:00:00Z');
    const resolvida = conversa('r', { departamento: 'suporte', departamentoNome: 'Suporte', responsavel: null });
    const parada = montarFila({ esperando: [], conversas: [resolvida], entregas: [], aguardandoOk: [] }, { vista: 'fila', agoraMs });
    expect(parada.ordem).toEqual([]);
    expect(parada.contagens.fila).toBe(0);
    const voltou = montarFila(
      { esperando: [espera('r', '2026-10-12T11:00:00Z')], conversas: [resolvida], entregas: [], aguardandoOk: [], meusDepartamentos: ['suporte'] },
      { vista: 'fila', agoraMs },
    );
    expect(voltou.ordem).toEqual(['r']);
    expect(voltou.secoes[0]?.linhas[0]).toMatchObject({ departamento: 'suporte', responsavel: null });
    const dept = montarFila(
      { esperando: [], conversas: [resolvida], entregas: [], aguardandoOk: [], meusDepartamentos: ['suporte'] },
      { vista: 'departamento', agoraMs },
    );
    expect(dept.ordem).toEqual(['r']);
  });

  it('contagens de fila e minhas não dependem da vista nem do filtro', () => {
    const entrada = {
      esperando: [espera('a', '2026-10-07T09:00:00Z'), espera('b', '2026-10-07T09:30:00Z')],
      conversas: [conversa('a', { responsavel: 'ana' }), conversa('b'), conversa('c', { responsavel: 'ana', arquivada: true })],
      entregas: [],
      aguardandoOk: [],
    };
    for (const vista of ['fila', 'minhas', 'todas'] as const) {
      const f = montarFila(entrada, { vista, eu: 'ana', filtro: 'nada disso' });
      expect(f.contagens).toEqual({ esperando: 2, ia: 0, fila: 1, minhas: 2 });
    }
  });

  describe('msg nova: prioridade, pílula e Paradas pela ultimaEm', () => {
    const AGORA = Date.parse('2026-12-15T12:00:00.000Z');
    const H = 3_600_000;
    const D = 24 * H;

    it('Esperando: temNova sobe acima da vista com mais espera; temMsgNova e naoLidas >= 1 mesmo com naoLidas 0', () => {
      const entrada = {
        esperando: [
          espera('visto-5d', '2026-12-10T12:00:00.000Z', { temNova: false, ultimaEm: '2026-12-10T12:00:00.000Z' }),
          espera('nova-2d', '2026-12-13T12:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T11:55:00.000Z' }),
        ],
        conversas: [
          conversa('visto-5d', { naoLidas: 0 }),
          conversa('nova-2d', { naoLidas: 0 }),
        ],
        entregas: [],
        aguardandoOk: [],
      };
      const f = montarFila(entrada, { vista: 'esperando', agoraMs: AGORA });
      const linhas = f.secoes.find((s) => s.id === 'esperando')?.linhas ?? [];
      expect(linhas.map((l) => l.slug)).toEqual(['nova-2d', 'visto-5d']);
      expect(linhas[0]).toMatchObject({ temMsgNova: true, naoLidas: 1, esperaDesde: '2026-12-13T12:00:00.000Z' });
      expect(linhas[1]?.temMsgNova).toBeFalsy();
    });

    it('Esperando: duas temNova ordenam por ultimaEm desc; empate por desde antigo e depois mencao', () => {
      const entrada = {
        esperando: [
          espera('antiga-msg', '2026-12-14T10:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T10:00:00.000Z' }),
          espera('recente-msg', '2026-12-14T11:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T11:00:00.000Z' }),
          espera('empate-a', '2026-12-13T08:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T09:00:00.000Z' }),
          espera('empate-b', '2026-12-13T09:00:00.000Z', {
            temNova: true,
            ultimaEm: '2026-12-15T09:00:00.000Z',
            motivo: 'mentioned',
          }),
        ],
        conversas: ['antiga-msg', 'recente-msg', 'empate-a', 'empate-b'].map((s) => conversa(s)),
        entregas: [],
        aguardandoOk: [],
      };
      const f = montarFila(entrada, { vista: 'esperando', agoraMs: AGORA });
      expect(f.secoes[0]?.linhas.map((l) => l.slug)).toEqual(['recente-msg', 'antiga-msg', 'empate-a', 'empate-b']);
      // Mesma ultimaEm: desde mais antigo primeiro; empate-a (08h) antes de empate-b (09h mentioned).
      // Com mesma ultimaEm e desde diferente já desempatou — mencao só no empate total de desde.
      const empatadas = {
        esperando: [
          espera('so-espera', '2026-12-13T10:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T09:00:00.000Z' }),
          espera('com-mencao', '2026-12-13T10:00:00.000Z', {
            temNova: true,
            ultimaEm: '2026-12-15T09:00:00.000Z',
            motivo: 'mentioned',
          }),
        ],
        conversas: [conversa('so-espera'), conversa('com-mencao')],
        entregas: [],
        aguardandoOk: [],
      };
      expect(montarFila(empatadas, { vista: 'esperando', agoraMs: AGORA }).secoes[0]?.linhas.map((l) => l.slug)).toEqual([
        'com-mencao',
        'so-espera',
      ]);
    });

    it('Paradas > 7d: ultimaEm recente sai de Paradas; ultimaEm antiga fica; temNova no topo das paradas', () => {
      const entrada = {
        esperando: [
          espera('reativada', '2026-12-05T12:00:00.000Z', {
            temNova: true,
            ultimaEm: '2026-12-15T11:55:00.000Z',
          }),
          espera('parada', '2026-12-01T12:00:00.000Z', {
            temNova: false,
            ultimaEm: '2026-12-01T12:00:00.000Z',
          }),
          espera('parada-marcada', '2026-12-02T12:00:00.000Z', {
            temNova: true,
            ultimaEm: '2026-12-02T12:00:00.000Z',
          }),
        ],
        conversas: [conversa('reativada'), conversa('parada'), conversa('parada-marcada')],
        entregas: [],
        aguardandoOk: [],
      };
      const f = montarFila(entrada, { vista: 'esperando', agoraMs: AGORA, paradasAbertas: true });
      expect(f.secoes.find((s) => s.id === 'esperando')?.linhas.map((l) => l.slug)).toEqual(['reativada']);
      expect(f.secoes.find((s) => s.id === 'esperando')?.linhas[0]).toMatchObject({
        esperaDesde: '2026-12-05T12:00:00.000Z',
        temMsgNova: true,
      });
      expect(f.secoes.find((s) => s.id === 'paradas')?.linhas.map((l) => l.slug)).toEqual([
        'parada-marcada',
        'parada',
      ]);
      expect(AGORA - Date.parse('2026-12-05T12:00:00.000Z')).toBeGreaterThan(7 * D);
    });

    it('Todas com ordenacao espera e Fila propagam temMsgNova e naoLidas >= 1', () => {
      const entrada = {
        esperando: [
          espera('dm-vista', '2026-12-10T12:00:00.000Z', { temNova: false, ultimaEm: '2026-12-10T12:00:00.000Z' }),
          espera('dm-nova', '2026-12-14T12:00:00.000Z', { temNova: true, ultimaEm: '2026-12-15T11:50:00.000Z' }),
        ],
        conversas: [
          conversa('dm-vista', { naoLidas: 0, ultimaEm: '2026-12-10T12:00:00.000Z' }),
          conversa('dm-nova', { naoLidas: 0, ultimaEm: '2026-12-15T11:50:00.000Z' }),
        ],
        entregas: [],
        aguardandoOk: [],
      };
      const todas = montarFila(entrada, { vista: 'todas', ordenacao: 'espera', agoraMs: AGORA });
      const ordemTodas = todas.secoes.flatMap((s) => s.linhas).map((l) => l.slug);
      expect(ordemTodas[0]).toBe('dm-nova');
      expect(todas.secoes.flatMap((s) => s.linhas).find((l) => l.slug === 'dm-nova')).toMatchObject({
        temMsgNova: true,
        naoLidas: 1,
      });
      const fila = montarFila(entrada, { vista: 'fila', agoraMs: AGORA });
      expect(fila.secoes[0]?.linhas.map((l) => l.slug)).toEqual(['dm-nova', 'dm-vista']);
      expect(fila.secoes[0]?.linhas[0]).toMatchObject({ temMsgNova: true, naoLidas: 1 });
    });

    it('vista nao_lidas: espera temNova com naoLidas 0 e markedUnread false aparece com pílula', () => {
      const entrada = {
        esperando: [
          espera('pendente-nova', '2026-12-14T12:00:00.000Z', {
            temNova: true,
            ultimaEm: '2026-12-15T11:00:00.000Z',
          }),
        ],
        conversas: [conversa('pendente-nova', { naoLidas: 0, markedUnread: false })],
        entregas: [],
        aguardandoOk: [],
      };
      const f = montarFila(entrada, { vista: 'nao_lidas', agoraMs: AGORA });
      const linha = f.secoes.flatMap((s) => s.linhas).find((l) => l.slug === 'pendente-nova');
      expect(linha).toMatchObject({ temMsgNova: true, naoLidas: 1 });
    });

    it('contagensPorLinha.naoLidas >= 1 com temNova e naoLidas 0; foraDaLista ordena por ultimaEm', () => {
      const entrada = {
        esperando: [
          espera('dm-na-lista', '2026-12-14T12:00:00.000Z', {
            linha: 'principal',
            temNova: true,
            ultimaEm: '2026-12-15T11:00:00.000Z',
          }),
          espera('dm-fora', '2026-12-01T12:00:00.000Z', {
            temNova: false,
            ultimaEm: '2026-12-15T11:30:00.000Z',
            nome: 'Fora',
          }),
        ],
        conversas: [conversa('dm-na-lista', { linha: 'principal', naoLidas: 0, ultimaEm: '2026-12-14T12:00:00.000Z' })],
        entregas: [],
        aguardandoOk: [],
      };
      const f = montarFila(entrada, { vista: 'todas', agoraMs: AGORA });
      expect(f.contagensPorLinha?.principal?.naoLidas).toBeGreaterThanOrEqual(1);
      const conversas = f.secoes.find((s) => s.id === 'conversas')?.linhas ?? [];
      expect(conversas.map((l) => l.slug)).toEqual(['dm-fora', 'dm-na-lista']);
      expect(conversas[0]?.ultimaEm).toBe('2026-12-15T11:30:00.000Z');
    });
  });
});

describe('rotuloEstadoIa', () => {
  it('descreve cada estado em poucas palavras', () => {
    expect(rotuloEstadoIa({ tipo: 'entregando', atual: 1, total: 2, enviados: 0 })).toBe('entregando 1/2');
    expect(rotuloEstadoIa({ tipo: 'agendado', hora: '15:40' })).toBe('agendado 15:40');
    expect(rotuloEstadoIa({ tipo: 'ok', n: 4 })).toBe('espera seu OK');
  });
});

describe('dividirPrevia', () => {
  it('separa quem falou do texto e tira os colchetes da mídia', () => {
    expect(dividirPrevia('Carla: O relatório veio zerado')).toEqual({ de: 'Carla', texto: 'O relatório veio zerado' });
    expect(dividirPrevia('Renato: [áudio]')).toEqual({ de: 'Renato', texto: 'áudio' });
    expect(dividirPrevia('Loja: Ana: Horário: 10h', 'Loja: Ana')).toEqual({ de: 'Loja: Ana', texto: 'Horário: 10h' });
    expect(dividirPrevia('sem autor')).toEqual({ de: null, texto: 'sem autor' });
    expect(dividirPrevia(null)).toBeNull();
  });
});

describe('autoria', () => {
  const equipe = [
    { id: '@dono', nome: 'Marcos' },
    { id: 'ana', nome: 'Ana Luísa' },
    { id: 'bia', nome: 'Beatriz' },
    { id: 'gerente', nome: 'Carlos' },
  ];
  const painel = (usuario?: string) => ({ fromMe: true, ator: 'painel', usuario });
  it('o dono vê Você nas próprias mensagens e o nome de exibição da equipe', () => {
    const dono = { eu: '@dono', equipe };
    expect(autoria(painel('operador'), 'operador', false, dono)?.quem).toBe('Você');
    expect(autoria(painel('ana'), 'operador', false, dono)?.quem).toBe('Ana Luísa');
    expect(autoria(painel('gerente'), 'operador', false, dono)?.quem).toBe('Carlos');
  });
  it.each(['ana', 'gerente'])('atendente ou administrador (%s) só vê Você no próprio envio pelo painel', (eu) => {
    const leitor = { eu, equipe };
    const ver = (m: Parameters<typeof autoria>[0]) => autoria(m, 'operador', false, leitor);
    expect(ver(painel(eu))).toEqual({ id: 'painel', quem: 'Você', via: 'pelo painel' });
    expect(ver(painel('operador'))?.quem).toBe('Marcos');
    expect(ver(painel('bia'))?.quem).toBe('Beatriz');
    expect(ver(painel('conta-antiga'))?.quem).toBe('conta-antiga');
    expect(ver(painel())?.quem).toBe('Loja');
    expect(ver({ fromMe: true, origem: 'celular' })).toEqual({ id: 'celular', quem: 'Loja', via: 'pelo celular' });
    expect(ver({ fromMe: true, origem: 'web' })).toEqual({ id: 'web', quem: 'Loja', via: 'pelo WhatsApp Web' });
    expect(ver({ fromMe: true })?.quem).toBe('Loja');
    expect(ver({ fromMe: true, origem: 'coletor' })?.quem).toBe('Loja');
    expect(ver({ fromMe: true, origem: 'ia_meta' })?.quem).toBe('IA da Meta');
    expect(autoria({ fromMe: true, origem: 'coletor' }, 'operador', true, leitor)?.quem).toBe('IA');
  });
  it('recebida não tem autoria própria', () => {
    expect(autoria({ fromMe: false }, 'dono')).toBeNull();
  });
  it('separa celular, web, painel, equipe, IA e IA da Meta', () => {
    expect(autoria({ fromMe: true, origem: 'celular' }, 'dono')).toEqual({ id: 'celular', quem: 'Você', via: 'pelo celular' });
    expect(autoria({ fromMe: true, origem: 'web' }, 'dono')).toEqual({ id: 'web', quem: 'Você', via: 'pelo WhatsApp Web' });
    expect(autoria({ fromMe: true, origem: 'coletor', ator: 'painel', usuario: 'dono' }, 'dono')).toEqual({
      id: 'painel',
      quem: 'Você',
      via: 'pelo painel',
    });
    expect(autoria({ fromMe: true, origem: 'coletor', ator: 'painel', usuario: 'ana' }, 'dono')).toEqual({
      id: 'equipe',
      quem: 'ana',
      via: 'pelo painel',
    });
    expect(autoria({ fromMe: true, origem: 'coletor' }, 'dono', true)).toEqual({ id: 'ia', quem: 'IA', via: 'pelo agente' });
    expect(autoria({ fromMe: true, origem: 'ia_meta' }, 'dono')).toEqual({ id: 'meta', quem: 'IA da Meta', via: 'em nome da conta' });
    expect(autoria({ fromMe: true }, null)).toEqual({ id: 'voce', quem: 'Você', via: null });
  });
  it('envio do coletor sem entrega da fila (painel antigo, API) fica neutro, não vira IA', () => {
    expect(autoria({ fromMe: true, origem: 'coletor' }, 'dono')).toEqual({ id: 'voce', quem: 'Você', via: null });
    expect(autoria({ fromMe: true, origem: 'coletor' }, 'dono', false)).toEqual({ id: 'voce', quem: 'Você', via: null });
  });
});

describe('continuaSequencia', () => {
  const m = (sender: string, timestamp: string, extra: Record<string, unknown> = {}) => ({ sender, timestamp, type: 'text', ...extra });
  it('mesma pessoa em menos de 5 min no mesmo dia continua o bloco', () => {
    expect(continuaSequencia(m('a', '2026-10-07T12:00:00Z'), m('a', '2026-10-07T12:04:00Z'), null)).toBe(true);
    expect(continuaSequencia(m('a', '2026-10-07T12:00:00Z'), m('a', '2026-10-07T12:06:00Z'), null)).toBe(false);
    expect(continuaSequencia(m('a', '2026-10-07T12:00:00Z'), m('b', '2026-10-07T12:01:00Z'), null)).toBe(false);
  });
  it('vira o dia em Brasília, quebra o bloco', () => {
    expect(continuaSequencia(m('a', '2026-10-08T02:58:00Z'), m('a', '2026-10-08T03:01:00Z'), null)).toBe(false);
  });
  it('mensagens próprias só continuam com a mesma autoria', () => {
    const celular = m('eu', '2026-10-07T12:00:00Z', { fromMe: true, origem: 'celular' });
    const ia = m('eu', '2026-10-07T12:01:00Z', { fromMe: true, origem: 'coletor' });
    expect(continuaSequencia(celular, ia, null)).toBe(false);
    expect(continuaSequencia(ia, { ...ia, timestamp: '2026-10-07T12:02:00Z' }, null)).toBe(true);
  });
  it('chamada nunca agrupa', () => {
    expect(continuaSequencia(m('a', '2026-10-07T12:00:00Z', { type: 'call' }), m('a', '2026-10-07T12:01:00Z'), null)).toBe(false);
  });
  it('contas diferentes nunca se juntam em um bloco, mesmo com nome de exibição igual', () => {
    const a = m('eu', '2026-10-07T12:00:00Z', { fromMe: true, ator: 'painel', usuario: 'ana' });
    const b = { ...a, timestamp: '2026-10-07T12:01:00Z' };
    expect(continuaSequencia(a, b, 'dono')).toBe(true);
    expect(continuaSequencia(a, { ...b, usuario: 'ana2' }, 'dono')).toBe(false);
    expect(continuaSequencia(a, { ...b, usuario: 'dono' }, 'dono')).toBe(false);
  });
});

describe('agruparReacoes', () => {
  it('soma por emoji na ordem em que apareceram e lista quem reagiu', () => {
    expect(
      agruparReacoes([
        { emoji: '👍', by: 'Ana', fromMe: false },
        { emoji: '❤️', by: 'Bia', fromMe: false },
        { emoji: '👍', by: 'eu', fromMe: true },
      ]),
    ).toEqual([
      { emoji: '👍', n: 2, quem: ['Ana', 'você'] },
      { emoji: '❤️', n: 1, quem: ['Bia'] },
    ]);
  });
});

describe('pessoasDaConversa', () => {
  const r = (sender: string, senderName: string, timestamp: string, fromMe = false) => ({ sender, senderName, timestamp, fromMe });
  it('conta quem escreveu (menos a própria conta), mais ativo primeiro', () => {
    const pessoas = pessoasDaConversa(
      [
        r('1@s', 'Paulo', '2026-10-01T10:00:00Z'),
        r('2@s', 'Juliana', '2026-10-02T10:00:00Z'),
        r('1@s', 'Paulo', '2026-10-03T10:00:00Z'),
        r('9@s', 'Eu', '2026-10-03T11:00:00Z', true),
        r('3@s', 'Ana', '2026-10-04T10:00:00Z'),
      ],
      { papel: (id) => (id === '3' ? 'team' : 'client'), nome: (n) => n },
    );
    expect(pessoas).toEqual([
      { id: '1', nome: 'Paulo', papel: 'client', mensagens: 2, ultimaEm: '2026-10-03T10:00:00Z', jid: '1@s' },
      { id: '3', nome: 'Ana', papel: 'team', mensagens: 1, ultimaEm: '2026-10-04T10:00:00Z', jid: '3@s' },
      { id: '2', nome: 'Juliana', papel: 'client', mensagens: 1, ultimaEm: '2026-10-02T10:00:00Z', jid: '2@s' },
    ]);
  });

  it('junta LID e telefone da mesma pessoa pela chave', () => {
    const pessoas = pessoasDaConversa(
      [
        r('111@lid', 'Itiel', '2026-10-01T10:00:00Z'),
        r('5511999999999@s.whatsapp.net', 'Itiel', '2026-10-02T10:00:00Z'),
        r('111@lid', 'Itiel', '2026-10-03T10:00:00Z'),
        r('222@lid', 'Carla', '2026-10-04T10:00:00Z'),
      ],
      {
        papel: () => 'client',
        nome: (n) => n,
        chave: (id) => (id === '111' ? '5511999999999' : id),
      },
    );
    expect(pessoas).toEqual([
      { id: '5511999999999', nome: 'Itiel', papel: 'client', mensagens: 3, ultimaEm: '2026-10-03T10:00:00Z', jid: '111@lid' },
      { id: '222', nome: 'Carla', papel: 'client', mensagens: 1, ultimaEm: '2026-10-04T10:00:00Z', jid: '222@lid' },
    ]);
  });
});

describe('midiaDaConversa', () => {
  it('conta a mídia e devolve as mais recentes primeiro', () => {
    const m = (id: string, type: string, mediaPath: string | null) => ({ id, type, mediaPath, timestamp: `2026-10-0${id}T10:00:00Z` });
    const r = midiaDaConversa([m('1', 'image', 'a/1.jpg'), m('2', 'text', null), m('3', 'audio', 'a/3.ogg'), m('4', 'document', 'a/4.pdf')], 2);
    expect(r.total).toBe(3);
    expect(r.recentes.map((x) => x.id)).toEqual(['4', '3']);
  });
});

describe('desdeQuando', () => {
  it('usa a primeira mensagem; sem registro, null', () => {
    expect(desdeQuando('2026-08-01T12:00:00Z')).toBe('conversa desde ago 2026');
    expect(desdeQuando(null)).toBeNull();
    expect(desdeQuando('lixo')).toBeNull();
  });
});

describe('datas em Brasília', () => {
  const agora = Date.parse('2026-10-07T18:00:00Z');
  it('hora curta e quando curto', () => {
    expect(horaCurta('2026-10-07T18:40:00Z')).toBe('15:40');
    expect(quandoCurto('2026-10-07T13:05:00Z', agora)).toBe('10:05');
    expect(quandoCurto('2026-10-06T13:05:00Z', agora)).toBe('ontem');
    expect(quandoCurto('2026-09-20T13:05:00Z', agora)).toBe('20/09');
    expect(quandoCurto('2025-09-20T13:05:00Z', agora)).toBe('20/09/25');
    expect(quandoCurto(null, agora)).toBe('');
  });
  it('rótulo do separador de dia', () => {
    expect(rotuloDia('2026-10-07T12:00:00Z', agora)).toBe('hoje');
    expect(rotuloDia('2026-10-06T12:00:00Z', agora)).toBe('ontem');
    expect(rotuloDia('2026-08-12T12:00:00Z', agora)).toBe('12 de agosto');
    expect(rotuloDia('2025-08-12T12:00:00Z', agora)).toBe('12 de agosto de 2025');
  });
});

describe('ligarEntregas', () => {
  const ia = (id: string, timestamp: string) => ({ id, timestamp, fromMe: true, origem: 'coletor' });
  const ev = (ticket: string, estado: string, ts: string, extra: Record<string, unknown> = {}) => ({
    ts,
    ticket,
    slug: 'g',
    estado,
    motivo: null,
    enviados: 0,
    total: 3,
    iniciadoEm: null,
    ...extra,
  });

  it('numera os balões da IA dentro da janela da entrega', () => {
    const r = ligarEntregas(
      [
        { id: 'c1', timestamp: '2026-10-07T12:00:30Z', fromMe: false },
        ia('a', '2026-10-07T12:00:10Z'),
        ia('b', '2026-10-07T12:00:25Z'),
        ia('c', '2026-10-07T12:00:40Z'),
        ia('depois', '2026-10-07T13:00:00Z'),
      ],
      [
        ev('t1', 'agendado', '2026-10-07T11:59:00Z'),
        ev('t1', 'entregando', '2026-10-07T12:00:00Z', { iniciadoEm: '2026-10-07T12:00:00Z' }),
        ev('t1', 'entregue', '2026-10-07T12:00:41Z', { enviados: 3 }),
      ],
      Date.parse('2026-10-07T14:00:00Z'),
    );
    expect(r.baloes).toEqual({
      a: { ticket: 't1', n: 1, total: 3 },
      b: { ticket: 't1', n: 2, total: 3 },
      c: { ticket: 't1', n: 3, total: 3 },
    });
    expect(r.avisos).toEqual([]);
  });

  it('mensagem do painel ou do celular nunca vira balão da IA', () => {
    const r = ligarEntregas(
      [
        { id: 'p', timestamp: '2026-10-07T12:00:10Z', fromMe: true, origem: 'coletor', ator: 'painel' },
        { id: 'cel', timestamp: '2026-10-07T12:00:12Z', fromMe: true, origem: 'celular' },
        ia('a', '2026-10-07T12:00:20Z'),
      ],
      [
        ev('t1', 'entregando', '2026-10-07T12:00:00Z', { iniciadoEm: '2026-10-07T12:00:00Z', total: 1 }),
        ev('t1', 'entregue', '2026-10-07T12:00:21Z', { enviados: 1, total: 1 }),
      ],
      Date.parse('2026-10-07T14:00:00Z'),
    );
    expect(Object.keys(r.baloes)).toEqual(['a']);
  });

  it('entrega interrompida vira aviso com o que não saiu', () => {
    const r = ligarEntregas(
      [ia('a', '2026-10-07T12:00:10Z')],
      [
        ev('t1', 'entregando', '2026-10-07T12:00:00Z', { iniciadoEm: '2026-10-07T12:00:00Z' }),
        ev('t1', 'interrompido', '2026-10-07T12:00:20Z', { motivo: 'mensagem_nova', enviados: 1 }),
        ev('t2', 'entregando', '2026-10-07T13:00:00Z', { iniciadoEm: '2026-10-07T13:00:00Z', total: 2 }),
        ev('t2', 'interrompido', '2026-10-07T13:00:05Z', { motivo: 'operador_respondeu', enviados: 0, total: 2 }),
        ev('t3', 'entregando', '2026-10-07T14:00:00Z', { iniciadoEm: '2026-10-07T14:00:00Z', total: 1 }),
        ev('t3', 'cancelado', '2026-10-07T14:00:02Z', { motivo: 'operador', enviados: 0, total: 1 }),
      ],
      Date.parse('2026-10-07T15:00:00Z'),
    );
    expect(r.baloes).toEqual({ a: { ticket: 't1', n: 1, total: 3 } });
    expect(r.avisos).toEqual([
      { ts: '2026-10-07T12:00:20Z', ticket: 't1', texto: 'Entrega interrompida: chegou mensagem nova antes do 2º balão. Os outros 2 não saíram.' },
      { ts: '2026-10-07T13:00:05Z', ticket: 't2', texto: 'Entrega interrompida: você respondeu antes do 1º balão. Os 2 balões não saíram.' },
      { ts: '2026-10-07T14:00:02Z', ticket: 't3', texto: 'Entrega cancelada antes do 1º balão. Nada saiu.' },
    ]);
  });

  it('troca por resposta nova sem nada enviado não vira aviso', () => {
    const r = ligarEntregas(
      [],
      [ev('t1', 'cancelado', '2026-10-07T12:00:20Z', { motivo: 'substituido', enviados: 0 })],
      Date.parse('2026-10-07T15:00:00Z'),
    );
    expect(r.avisos).toEqual([]);
  });

  it('entrega ainda saindo numera o que já chegou', () => {
    const r = ligarEntregas(
      [ia('a', '2026-10-07T12:00:10Z')],
      [ev('t1', 'entregando', '2026-10-07T12:00:00Z', { iniciadoEm: '2026-10-07T12:00:00Z', total: 2 })],
      Date.parse('2026-10-07T12:00:30Z'),
    );
    expect(r.baloes).toEqual({ a: { ticket: 't1', n: 1, total: 2 } });
  });
});

describe('rotuloDosBaloes', () => {
  const b = (n: number, total: number) => ({ ticket: 't', n, total });
  it('um balão diz qual é; vários seguidos viram faixa', () => {
    expect(rotuloDosBaloes([b(1, 3)])).toBe('1 de 3 balões');
    expect(rotuloDosBaloes([b(1, 3), b(2, 3), b(3, 3)])).toBe('1–3 de 3 balões');
    expect(rotuloDosBaloes([b(2, 3), b(3, 3)])).toBe('2–3 de 3 balões');
    expect(rotuloDosBaloes([b(1, 1)])).toBe('1 balão');
    expect(rotuloDosBaloes([])).toBe('');
  });
});

describe('blocosDaConversa', () => {
  const msg = (id: string, sender: string, timestamp: string, extra: Record<string, unknown> = {}) => ({
    tipo: 'msg' as const,
    m: { id, sender, timestamp, type: 'text', ...extra },
  });
  const ia = (id: string, timestamp: string) => msg(id, 'eu', timestamp, { fromMe: true, origem: 'coletor' });

  it('mesma pessoa em sequência continua o bloco; aviso no meio quebra', () => {
    const r = blocosDaConversa(
      [
        msg('a', 'x', '2026-10-07T12:00:00Z'),
        msg('b', 'x', '2026-10-07T12:01:00Z'),
        { tipo: 'aviso' as const },
        msg('c', 'x', '2026-10-07T12:02:00Z'),
        msg('d', 'y', '2026-10-07T12:02:30Z'),
      ],
      {},
      null,
    );
    expect([...r.continua]).toEqual(['b']);
  });

  it('balões da mesma entrega viram um bloco com o rótulo no primeiro', () => {
    const t = (n: number) => ({ ticket: 't1', n, total: 3 });
    const r = blocosDaConversa(
      [ia('a', '2026-10-07T12:00:00Z'), ia('b', '2026-10-07T12:00:20Z'), ia('c', '2026-10-07T12:00:40Z')],
      { a: t(1), b: t(2), c: t(3) },
      null,
    );
    expect([...r.continua]).toEqual(['b', 'c']);
    expect(r.rotulos).toEqual({ a: { texto: '1–3 de 3 balões', ticket: 't1' } });
  });

  it('entrega nova logo depois abre outro bloco, e balão depois de mensagem solta também', () => {
    const r = blocosDaConversa(
      [ia('solta', '2026-10-07T12:00:00Z'), ia('a', '2026-10-07T12:00:10Z'), ia('b', '2026-10-07T12:00:30Z')],
      { a: { ticket: 't1', n: 1, total: 1 }, b: { ticket: 't2', n: 1, total: 2 } },
      null,
    );
    expect([...r.continua]).toEqual([]);
    expect(r.rotulos).toEqual({ a: { texto: '1 balão', ticket: 't1' }, b: { texto: '1 de 2 balões', ticket: 't2' } });
  });
});

describe('ultimoGroupJid', () => {
  it('pula a chamada sintética (sem jid) e acha o último jid de verdade', () => {
    expect(ultimoGroupJid([{ groupJid: '1@g.us' }, { groupJid: '2@g.us' }, { groupJid: '' }])).toBe('2@g.us');
    expect(ultimoGroupJid([{ groupJid: '' }])).toBeNull();
    expect(ultimoGroupJid([])).toBeNull();
  });
});

describe('podeAssumirConversa', () => {
  it('oferece assumir quando a conversa é de outro colega (sem IA autônoma)', () => {
    expect(podeAssumirConversa({ verde: false, meu: false, autonomo: false })).toBe(true);
  });

  it('não oferece assumir na conversa que já é minha, a menos que a IA esteja autônoma', () => {
    expect(podeAssumirConversa({ verde: false, meu: true, autonomo: false })).toBe(false);
    expect(podeAssumirConversa({ verde: false, meu: true, autonomo: true })).toBe(true);
  });

  it('nunca oferece assumir numa conversa resolvida', () => {
    expect(podeAssumirConversa({ verde: true, meu: false, autonomo: false })).toBe(false);
    expect(podeAssumirConversa({ verde: true, meu: false, autonomo: true })).toBe(false);
  });
});

describe('vistaSalva', () => {
  it('restaura a vista salva para o dono, inclusive as só dele', () => {
    expect(vistaSalva('adiadas', true)).toBe('adiadas');
    expect(vistaSalva('resolvidas', true)).toBe('resolvidas');
    expect(vistaSalva('ia', true)).toBe('ia');
  });

  it('para atendente, ignora as vistas que só o dono vê (cairia numa lista vazia)', () => {
    expect(vistaSalva('adiadas', false)).toBeNull();
    expect(vistaSalva('resolvidas', false)).toBeNull();
    expect(vistaSalva('ia', false)).toBeNull();
    expect(vistaSalva('minhas', false)).toBe('minhas');
    expect(vistaSalva('fila', false)).toBe('fila');
  });

  it('valor desconhecido ou ausente vira null', () => {
    expect(vistaSalva('lixo', true)).toBeNull();
    expect(vistaSalva(null, false)).toBeNull();
  });
});

describe('pessoasDaConversa: JID com domínio e nome real', () => {
  const r = (sender: string, senderName: string, timestamp: string) => ({ sender, senderName, timestamp, fromMe: false });
  const opts = { papel: () => 'client' as const, nome: (n: string) => n };

  it('guarda o JID com @lid (a menção precisa do domínio) e tira o sufixo de aparelho', () => {
    const [p] = pessoasDaConversa([r('333:7@lid', 'Bruno', '2026-10-01T10:00:00Z')], opts);
    expect(p?.jid).toBe('333@lid');
  });

  it('usa o JID da mensagem mais recente quando LID e telefone são a mesma pessoa', () => {
    const [p] = pessoasDaConversa(
      [
        r('111@lid', 'Itiel', '2026-10-01T10:00:00Z'),
        r('5511999999999@s.whatsapp.net', 'Itiel', '2026-10-02T10:00:00Z'),
      ],
      { ...opts, chave: (id) => (id === '111' ? '5511999999999' : id) },
    );
    expect(p?.jid).toBe('5511999999999@s.whatsapp.net');
  });

  it('nome real que chega depois substitui o placeholder da primeira mensagem', () => {
    const [p] = pessoasDaConversa(
      [r('444@lid', 'desconhecido', '2026-10-01T10:00:00Z'), r('444@lid', 'Carla Nunes', '2026-10-02T10:00:00Z')],
      { papel: () => 'client', nome: (n) => (n === 'desconhecido' ? 'Contato' : n) },
    );
    expect(p?.nome).toBe('Carla Nunes');
  });

  it('o primeiro nome real vence: um nome posterior não troca o que já era real', () => {
    const [p] = pessoasDaConversa(
      [r('444@lid', 'Carla', '2026-10-01T10:00:00Z'), r('444@lid', 'Carla N.', '2026-10-02T10:00:00Z')],
      opts,
    );
    expect(p?.nome).toBe('Carla');
  });
});

describe('extensaoDoAudio', () => {
  it('casa a extensão com o mimeType gravado', () => {
    expect(extensaoDoAudio('audio/ogg;codecs=opus')).toBe('ogg');
    expect(extensaoDoAudio('audio/mp4')).toBe('m4a');
    expect(extensaoDoAudio('audio/webm;codecs=opus')).toBe('webm');
    expect(extensaoDoAudio('')).toBe('webm');
  });
});

describe('montarFila multi-linha', () => {
  const conversas = [
    conversa('dm-5511', { nome: 'Cliente Vendas', linha: 'principal', naoLidas: 2, ultimaEm: '2026-10-08T10:00:00Z' }),
    conversa('oficina--dm-5511', { nome: 'Cliente Oficina', linha: 'oficina', linhaRotulo: 'Oficina', linhaCor: 'warn', naoLidas: 5, ultimaEm: '2026-10-08T11:00:00Z' }),
    conversa('oficina--grupo-b', { nome: 'Grupo Oficina', linha: 'oficina', ultimaEm: '2026-10-08T09:00:00Z' }),
  ];
  const esperando = [
    espera('dm-5511', '2026-10-08T10:00:00Z', { linha: 'principal' }),
    espera('oficina--dm-5511', '2026-10-08T11:00:00Z', { linha: 'oficina', nome: 'Cliente Oficina' }),
  ];
  const entrada = { esperando, conversas, entregas: [], aguardandoOk: [], meusDepartamentos: [] };

  it('sem filtro de linha, lista as duas com o campo linha e rotulo/cor na LinhaFila', () => {
    const fila = montarFila(entrada, { vista: 'todas' });
    const slugs = fila.secoes.flatMap((s) => s.linhas.map((l) => l.slug));
    expect(slugs).toContain('oficina--dm-5511');
    const linhaOficina = fila.secoes.flatMap((s) => s.linhas).find((l) => l.slug === 'oficina--dm-5511')!;
    expect(linhaOficina).toMatchObject({ linha: 'oficina', linhaRotulo: 'Oficina', linhaCor: 'warn', tipo: 'dm' });
  });

  it('filtro por linha separa as conversas e a espera', () => {
    const fila = montarFila(entrada, { vista: 'todas', linha: 'oficina' });
    const slugs = fila.secoes.flatMap((s) => s.linhas.map((l) => l.slug)).sort();
    expect(slugs).toEqual(['oficina--dm-5511']);
    expect(montarFila(entrada, { vista: 'todas', tipo: 'grupo', linha: 'oficina' }).ordem).toEqual(['oficina--grupo-b']);
    const esp = montarFila(entrada, { vista: 'esperando', linha: 'oficina' });
    expect(esp.secoes.flatMap((s) => s.linhas.map((l) => l.slug))).toEqual(['oficina--dm-5511']);
  });

  it('contagensPorLinha conta esperando e não-lidas por linha, sem o filtro', () => {
    const fila = montarFila(entrada, { vista: 'todas', linha: 'oficina' });
    expect(fila.contagensPorLinha).toEqual({
      principal: { esperando: 1, naoLidas: 2 },
      oficina: { esperando: 1, naoLidas: 5 },
    });
  });
});
