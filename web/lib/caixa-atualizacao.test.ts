import { describe, expect, it } from 'vitest';
import type { ConversaFila, DadosFila } from './caixa';
import {
  aplicarAlteracoes,
  aplicarConfirmacaoNaConversa,
  assinaturaClassificacao,
  confirmarEm,
  confirmadoDeConversa,
  confirmacoesDeAtribuicao,
  confirmacoesDeVisto,
  conjuntoDePendentes,
  deveAplicarSnapshotFila,
  deveDispararClassificacao,
  fundirConfirmacoes,
  jobCsatPendente,
  mesclarSnapshotFila,
  pendentesNovos,
  resolvidaAposConfirmacao,
  type AlteracaoConfirmada,
} from './caixa-atualizacao';

// Riscos do plano (seção 0/O4: só a parte pura em Node; SSE/abas/reconexão
// ficam no roteiro de Chrome). Chaves completas, incl. telefone × LID.

const conversa = (extra: Partial<ConversaFila>): ConversaFila => ({
  slug: 'dm-5511',
  nome: 'Cliente',
  avatarPath: null,
  previa: 'oi',
  ultimaEm: '2026-12-12T12:09:00.000Z',
  naoLidas: 3,
  fixada: false,
  silenciada: false,
  arquivada: false,
  etiquetas: [],
  departamento: 'suporte',
  departamentoNome: 'Suporte',
  departamentoSugerido: false,
  responsavel: 'ana',
  responsavelNome: 'Ana Souza',
  status: 'aberta',
  ...extra,
});

const dados = (conversas: ConversaFila[], extra: Partial<DadosFila> = {}): DadosFila => ({
  esperando: [],
  conversas,
  entregas: [],
  aguardandoOk: [],
  eu: '@dono',
  departamentos: [],
  meusDepartamentos: [],
  geradoEm: 0,
  ...extra,
});

const T = (s: string) => `2026-12-12T${s}.000Z`;

describe('visto confirmado por chave (O1/O2)', () => {
  it('zera as não lidas só da chave confirmada; o irmão LID do dono segue não lido', () => {
    const alt: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:10:00'), confirmadoEmMs: Date.parse(T('12:10:00')) };
    const tel = aplicarConfirmacaoNaConversa(conversa({ naoLidas: 3 }), alt);
    const lid = aplicarConfirmacaoNaConversa(conversa({ slug: 'dm-9999', naoLidas: 2 }), { ...alt, chave: 'dm-9999' });
    expect(tel.naoLidas).toBe(0);
    // Sem confirmação para o LID (visto do dono é só a chave aberta), nada muda nele.
    expect(aplicarConfirmacaoNaConversa(conversa({ slug: 'dm-9999', naoLidas: 2 }), alt).naoLidas).toBe(2);
    expect(lid.naoLidas).toBe(0);
  });

  it('mensagem depois do vistoEm não é zerada (chegou durante a abertura)', () => {
    const alt: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:05:00'), confirmadoEmMs: Date.parse(T('12:05:00')) };
    expect(aplicarConfirmacaoNaConversa(conversa({ naoLidas: 4 }), alt).naoLidas).toBe(4);
  });

  it('confirmacoesDeVisto exige ok e vistoEm do servidor; sem chave gravada usa a solicitada', () => {
    expect(confirmacoesDeVisto({ ok: true, chaves: ['dm-5511', 'dm-9999'], vistoEm: T('12:10:00') }, 'dm-5511'))
      .toEqual([
        { chave: 'dm-5511', vistoEm: T('12:10:00'), confirmadoEmMs: Date.parse(T('12:10:00')) },
        { chave: 'dm-9999', vistoEm: T('12:10:00'), confirmadoEmMs: Date.parse(T('12:10:00')) },
      ]);
    expect(confirmacoesDeVisto({ ok: true, vistoEm: T('12:10:00') }, 'oficina--dm-5511')?.[0].chave).toBe('oficina--dm-5511');
    expect(confirmacoesDeVisto({ ok: false, vistoEm: T('12:10:00') }, 'dm-5511')).toBeNull();
    expect(confirmacoesDeVisto({ ok: true }, 'dm-5511')).toBeNull();
    expect(confirmacoesDeVisto({ ok: true, vistoEm: 'não-data' }, 'dm-5511')).toBeNull();
    expect(confirmacoesDeVisto(null, 'dm-5511')).toBeNull();
  });
});

describe('resolver/reabrir confirmados (O1/O2, riscos 1 e 2)', () => {
  const respResolver = {
    ok: true,
    aplicou: true,
    slug: 'dm-5511',
    canonico: 'dm-5511',
    chaves: ['dm-5511', 'dm-9999'],
    resolvidoEm: T('12:10:00'),
    atribuicao: { responsavel: null, departamento: 'suporte', desde: null },
  };

  it('confirmacoesDeAtribuicao resolver: chaves gravadas, instante do servidor e atribuição devolvida', () => {
    const confs = confirmacoesDeAtribuicao('resolver', 'dm-5511', respResolver, Date.now());
    expect(confs.map((c) => c.chave)).toEqual(['dm-5511', 'dm-9999']);
    expect(confs[0]).toMatchObject({ resolvidoEm: T('12:10:00'), status: 'resolvida', confirmadoEmMs: Date.parse(T('12:10:00')) });
    expect(confs[0].atribuicao).toEqual({ responsavel: null, departamento: 'suporte' });
  });

  it('ao delegar, mostra os nomes atuais sem esperar a próxima leitura da fila', () => {
    const fila = dados([conversa({ departamentoSugerido: true })], {
      equipe: [{ id: 'ana', nome: 'Ana Souza' }],
      departamentos: [{ id: 'loja', nome: 'Loja' }],
    });
    const alt = { chave: 'dm-5511', confirmadoEmMs: 10, atribuicao: { responsavel: 'ana', departamento: 'loja' } };
    expect(aplicarAlteracoes(fila, { [alt.chave]: alt }).dados.conversas[0]).toMatchObject({
      responsavelNome: 'Ana Souza', departamentoNome: 'Loja', departamentoSugerido: false,
    });
  });

  it('aplicar resolver marca resolvida e solta o responsável na linha certa', () => {
    const alt = confirmacoesDeAtribuicao('resolver', 'dm-5511', respResolver, Date.now())[0];
    const c = aplicarConfirmacaoNaConversa(conversa({}), alt);
    expect(c).toMatchObject({ status: 'resolvida', responsavel: null, responsavelNome: null });
  });

  it('mensagem nova depois do corte reabre mesmo com o overlay de resolver (risco 1)', () => {
    const alt = confirmacoesDeAtribuicao('resolver', 'dm-5511', respResolver, Date.now())[0];
    const c = aplicarConfirmacaoNaConversa(conversa({ ultimaEm: T('12:15:00'), naoLidas: 1 }), alt);
    expect(c.status).toBe('aberta');
    expect(c.naoLidas).toBe(1);
  });

  it('aplicou=false: reconcilia com a atribuição devolvida, sem presumir soltura', () => {
    const alt = confirmacoesDeAtribuicao(
      'resolver',
      'dm-5511',
      { ...respResolver, aplicou: false, atribuicao: { responsavel: 'bia', departamento: 'suporte' } },
      Date.now(),
    )[0];
    const c = aplicarConfirmacaoNaConversa(conversa({}), alt);
    expect(c.responsavel).toBe('bia');
    expect(c.responsavelNome).toBe('bia'); // login como reserva até a leitura seguinte trazer o nome
    expect(c.status).toBe('resolvida'); // o corte foi gravado e devolvido no resolvidoEm
  });

  it('reabrir: resolvidoEm nulo explícito e status aberta', () => {
    const confs = confirmacoesDeAtribuicao('reabrir', 'dm-5511', { ok: true, chaves: ['dm-5511'], resolvidoEm: null }, 1_000);
    expect(confs[0]).toMatchObject({ resolvidoEm: null, status: 'aberta', confirmadoEmMs: 1_000 });
    const c = aplicarConfirmacaoNaConversa(conversa({ status: 'resolvida' }), confs[0]);
    expect(c.status).toBe('aberta');
  });

  it('erro HTTP não vira confirmação (risco 2)', () => {
    expect(confirmacoesDeAtribuicao('resolver', 'dm-5511', { ok: false, error: 'x' }, Date.now())).toEqual([]);
    expect(confirmacoesDeAtribuicao('resolver', 'dm-5511', null, Date.now())).toEqual([]);
    expect(confirmacoesDeAtribuicao('resolver', 'dm-5511', { ok: true }, Date.now())[0]).toMatchObject({ chave: 'dm-5511' });
  });

  it('fundirConfirmacoes: clique duplo é idempotente; visto antigo não apaga resolver novo', () => {
    const a: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:01:00'), confirmadoEmMs: 1 };
    const b: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: T('12:10:00'), status: 'resolvida', confirmadoEmMs: 2 };
    const fundida = fundirConfirmacoes(a, b);
    expect(fundida).toMatchObject({ vistoEm: T('12:01:00'), resolvidoEm: T('12:10:00'), confirmadoEmMs: 2 });
    expect(fundirConfirmacoes(fundida, b)).toEqual(fundida);
    expect(confirmarEm({ 'dm-5511': a }, b)['dm-5511']).toEqual(fundida);
  });
});

describe('overlay sobre snapshots (O3)', () => {
  const alt: AlteracaoConfirmada = {
    chave: 'dm-5511',
    resolvidoEm: T('12:10:00'),
    status: 'resolvida',
    confirmadoEmMs: Date.parse(T('12:10:00')),
  };

  it('GET antigo (leitura começou antes da confirmação) não desfaz o resolver', () => {
    const antigo = dados([conversa({ status: 'aberta', responsavel: 'ana' })], { leituraIniciadaEm: Date.parse(T('12:00:00')) });
    const r = aplicarAlteracoes(antigo, { 'dm-5511': alt });
    expect(r.dados.conversas[0]).toMatchObject({ status: 'resolvida' });
    expect(r.vigentes['dm-5511']).toBe(alt);
    expect(r.incorporadas).toEqual([]);
  });

  it('GET novo (leitura começou depois) incorpora e aposenta o overlay', () => {
    const novo = dados([conversa({ status: 'resolvida', responsavel: null, responsavelNome: null })], {
      leituraIniciadaEm: Date.parse(T('12:11:00')),
    });
    const r = aplicarAlteracoes(novo, { 'dm-5511': alt });
    expect(r.dados.conversas[0]).toMatchObject({ status: 'resolvida' });
    expect(r.vigentes).toEqual({});
    expect(r.incorporadas).toEqual(['dm-5511']);
  });

  it('snapshot RSC sem leituraIniciadaEm não é ordenável: overlay vale e não aposenta', () => {
    const rsc = dados([conversa({ status: 'aberta' })]);
    const r = aplicarAlteracoes(rsc, { 'dm-5511': alt });
    expect(r.dados.conversas[0].status).toBe('resolvida');
    expect(r.vigentes['dm-5511']).toBe(alt);
  });

  it('resolver confirmado tira a espera anterior ao corte da lista de esperando', () => {
    const d = dados([conversa({})], {
      esperando: [
        { slug: 'dm-5511', nome: 'Cliente', motivo: 'client-waiting', de: 'Cliente', previa: 'oi', desde: T('12:00:00') },
        { slug: 'dm-5511', nome: 'Cliente', motivo: 'client-waiting', de: 'Cliente', previa: 'nova', desde: T('12:20:00') },
      ],
    });
    const r = aplicarAlteracoes(d, { 'dm-5511': alt });
    expect(r.dados.esperando.map((e) => e.desde)).toEqual([T('12:20:00')]);
  });

  it('props atrasadas depois da reconciliação são descartadas; as novas passam', () => {
    const atual = dados([], { leituraIniciadaEm: 200 });
    expect(mesclarSnapshotFila(atual, dados([], { leituraIniciadaEm: 100 }))).toBe(atual);
    const novo = dados([], { leituraIniciadaEm: 300 });
    expect(mesclarSnapshotFila(atual, novo)).toBe(novo);
    const semVersao = dados([]);
    expect(mesclarSnapshotFila(atual, semVersao)).toBe(semVersao);
  });

  it('sequência de buscas: resposta superada não se aplica (risco 3)', () => {
    expect(deveAplicarSnapshotFila(2, 1)).toBe(true);
    expect(deveAplicarSnapshotFila(1, 1)).toBe(false);
    expect(deveAplicarSnapshotFila(1, 2)).toBe(false);
  });
});

describe('classificação deduplicada (O8)', () => {
  it('assinatura ignora ordem e repetição; dispara só quando o conjunto muda', () => {
    const a = assinaturaClassificacao([
      { slug: 'b', desde: '2026-01-01T00:00:00Z' },
      { slug: 'a', desde: '2026-01-01T00:00:00Z' },
      { slug: 'a', desde: '2026-01-01T00:00:00Z' },
    ]);
    const b = assinaturaClassificacao([
      { slug: 'a', desde: '2026-01-01T00:00:00Z' },
      { slug: 'b', desde: '2026-01-01T00:00:00Z' },
    ]);
    expect(a).toBe(b);
    expect(deveDispararClassificacao(b, a, false)).toBe(false);
    expect(deveDispararClassificacao(b, a, true)).toBe(false);
    expect(deveDispararClassificacao(`${a};c|x`, a, false)).toBe(true);
    expect(deveDispararClassificacao(b, null, false)).toBe(true);
  });
});

describe('fundirConfirmacoes por recência (auditoria item 3)', () => {
  const resolverAntigo: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: T('12:10:00'), status: 'resolvida', confirmadoEmMs: 200 };
  const reabrirNovo: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: null, status: 'aberta', confirmadoEmMs: 300 };

  it('resolver antigo fundido DEPOIS do reabrir novo não ressuscita o resolvido', () => {
    const fundida = fundirConfirmacoes(reabrirNovo, resolverAntigo);
    expect(fundida).toMatchObject({ resolvidoEm: null, status: 'aberta', confirmadoEmMs: 300 });
  });

  it('reabrir antigo fundido depois do resolver novo não reabre', () => {
    const fundida = fundirConfirmacoes(resolverAntigo, { ...reabrirNovo, confirmadoEmMs: 100 });
    expect(fundida).toMatchObject({ resolvidoEm: T('12:10:00'), status: 'resolvida', confirmadoEmMs: 200 });
  });

  it('visto é independente da ordem: vale o maior instante nos dois sentidos', () => {
    const vistoNovo: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:20:00'), confirmadoEmMs: 50 };
    const vistoVelho: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:01:00'), confirmadoEmMs: 400 };
    expect(fundirConfirmacoes(resolverAntigo, vistoNovo).vistoEm).toBe(T('12:20:00'));
    expect(fundirConfirmacoes(vistoVelho, resolverAntigo).vistoEm).toBe(T('12:01:00'));
    // ...e o resolver sobrevive à fusão com o visto antigo de relógio maior.
    expect(fundirConfirmacoes(vistoVelho, resolverAntigo)).toMatchObject({ status: 'resolvida', confirmadoEmMs: 400 });
  });

  it('versão pós-escrita do servidor vence o corte pré-escrita na aposentadoria', () => {
    const confs = confirmacoesDeAtribuicao(
      'resolver',
      'dm-5511',
      { ok: true, chaves: ['dm-5511'], resolvidoEm: T('12:10:00'), confirmadoEmMs: Date.parse(T('12:10:05')) },
      Date.now(),
    );
    expect(confs[0].confirmadoEmMs).toBe(Date.parse(T('12:10:05')));
    // GET cuja leitura começou DURANTE a gravação (depois do corte, antes da versão) não aposenta.
    const durante = dados([conversa({ status: 'aberta' })], { leituraIniciadaEm: Date.parse(T('12:10:02')) });
    const r = aplicarAlteracoes(durante, { 'dm-5511': confs[0] });
    expect(r.dados.conversas[0].status).toBe('resolvida');
    expect(r.vigentes['dm-5511']).toBe(confs[0]);
    expect(r.incorporadas).toEqual([]);
  });
});

describe('versões por campo na fusão (auditoria item 1, reprodução do auditor)', () => {
  it('resolver@100 fundido com visto@300 e depois reabrir@200: aberta com o visto preservado', () => {
    const resolver100: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: T('12:10:00'), status: 'resolvida', atribuicao: { responsavel: null }, confirmadoEmMs: 100 };
    const visto300: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:20:00'), confirmadoEmMs: 300 };
    const reabrir200: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: null, status: 'aberta', atribuicao: { responsavel: 'ana' }, confirmadoEmMs: 200 };
    const fundida = fundirConfirmacoes(fundirConfirmacoes(resolver100, visto300), reabrir200);
    expect(fundida).toMatchObject({ resolvidoEm: null, status: 'aberta', vistoEm: T('12:20:00'), confirmadoEmMs: 300 });
    expect(fundida.atribuicao?.responsavel).toBe('ana'); // atribuição do reabrir@200 vence a do resolver@100
  });

  it('ordem inversa completa: reabrir@200, visto@300, resolver@100 tardio não ressuscita', () => {
    const resolver100: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: T('12:10:00'), status: 'resolvida', confirmadoEmMs: 100 };
    const visto300: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:20:00'), confirmadoEmMs: 300 };
    const reabrir200: AlteracaoConfirmada = { chave: 'dm-5511', resolvidoEm: null, status: 'aberta', confirmadoEmMs: 200 };
    const fundida = fundirConfirmacoes(fundirConfirmacoes(reabrir200, visto300), resolver100);
    expect(fundida).toMatchObject({ resolvidoEm: null, status: 'aberta', vistoEm: T('12:20:00') });
  });

  it('atribuição tem versão própria: soltar@250 vence resumo@100 mesmo com aggregate maior no meio', () => {
    const resumo100: AlteracaoConfirmada = { chave: 'dm-5511', atribuicao: { responsavel: 'ana', departamento: 'suporte' }, confirmadoEmMs: 100 };
    const visto300: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:20:00'), confirmadoEmMs: 300 };
    const soltou250: AlteracaoConfirmada = { chave: 'dm-5511', atribuicao: { responsavel: null }, confirmadoEmMs: 250 };
    const fundida = fundirConfirmacoes(fundirConfirmacoes(resumo100, visto300), soltou250);
    expect(fundida.atribuicao).toMatchObject({ responsavel: null, departamento: 'suporte' });
  });
});

describe('pendentes novos para classificar (auditoria item 1)', () => {
  const esp = (slug: string, desde: string) => ({ slug, desde });

  it('mera remoção da espera não é novidade; entrada nova é', () => {
    const antes = conjuntoDePendentes([esp('a', 't1'), esp('b', 't1')]);
    expect(pendentesNovos([esp('a', 't1')], antes)).toEqual([]);
    expect(pendentesNovos([esp('a', 't1'), esp('b', 't1')], antes)).toEqual([]);
    expect(pendentesNovos([esp('a', 't1'), esp('c', 't2')], antes)).toEqual([esp('c', 't2')]);
    expect(pendentesNovos([esp('a', 't9')], antes)).toEqual([esp('a', 't9')]);
  });
});

describe('corte x mensagem já recebida (auditoria item 4)', () => {
  it('resolvidaAposConfirmacao: mensagem posterior ao corte derruba a verde mesmo tendo chegado antes da resposta', () => {
    expect(resolvidaAposConfirmacao(T('12:10:00'), T('12:09:00'))).toBe(true);
    expect(resolvidaAposConfirmacao(T('12:10:00'), T('12:11:00'))).toBe(false);
    expect(resolvidaAposConfirmacao(T('12:10:00'), T('12:10:00'))).toBe(true);
    expect(resolvidaAposConfirmacao(T('12:10:00'), null)).toBe(true);
    expect(resolvidaAposConfirmacao(null, T('12:11:00'))).toBe(false);
  });

  it('confirmadoDeConversa: snapshot externo (outra aba) vira o estado confirmado da tela', () => {
    expect(confirmadoDeConversa(conversa({ status: 'resolvida', responsavel: null, responsavelNome: null }))).toEqual({
      resolvida: true,
      responsavel: null,
      responsavelNome: null,
      departamento: 'suporte',
      departamentoNome: 'Suporte',
      departamentoSugerido: false,
    });
    expect(confirmadoDeConversa(conversa({ status: 'aberta' })).resolvida).toBe(false);
  });
});

describe('msg nova no overlay O2/O3 (Task 6b)', () => {
  const espera = (extra: Partial<DadosFila['esperando'][number]> = {}) => ({
    slug: 'dm-5511',
    nome: 'Cliente',
    motivo: 'client-waiting' as const,
    de: 'Cliente',
    previa: 'oi',
    desde: T('12:00:00'),
    ultimaEm: T('12:09:00'),
    temNova: true,
    ...extra,
  });

  it('visto >= ultimaEm zera naoLidas, limpa markedUnread e temNova na hora', () => {
    const alt: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:10:00'), confirmadoEmMs: Date.parse(T('12:10:00')) };
    const d = dados([conversa({ naoLidas: 2, markedUnread: true })], { esperando: [espera()] });
    const r = aplicarAlteracoes(d, { 'dm-5511': alt });
    expect(r.dados.conversas[0]).toMatchObject({ naoLidas: 0, markedUnread: false });
    expect(r.dados.esperando[0].temNova).toBe(false);
  });

  it('visto < ultimaEm (mensagem chegou depois) preserva temNova e naoLidas', () => {
    const alt: AlteracaoConfirmada = { chave: 'dm-5511', vistoEm: T('12:05:00'), confirmadoEmMs: Date.parse(T('12:05:00')) };
    const d = dados([conversa({ naoLidas: 2 })], { esperando: [espera()] });
    const r = aplicarAlteracoes(d, { 'dm-5511': alt });
    expect(r.dados.conversas[0].naoLidas).toBe(2);
    expect(r.dados.esperando[0].temNova).toBe(true);
  });

  it('resolvidoEm não remove espera reativada (desde antes do corte, ultimaEm depois)', () => {
    const alt: AlteracaoConfirmada = {
      chave: 'dm-5511',
      resolvidoEm: T('12:10:00'),
      status: 'resolvida',
      confirmadoEmMs: Date.parse(T('12:10:00')),
    };
    const d = dados([conversa({})], {
      esperando: [espera({ desde: T('12:00:00'), ultimaEm: T('12:20:00') })],
    });
    const r = aplicarAlteracoes(d, { 'dm-5511': alt });
    expect(r.dados.esperando).toHaveLength(1);
  });
});

describe('CSAT (O9)', () => {
  it('jobCsatPendente acha só o csat aguardando aprovação da própria chave', () => {
    const jobs = [
      { tipo: 'csat', estado: 'aguardando_aprovacao', slug: 'dm-5511', chave: 'dm-5511', id: '1' },
      { tipo: 'outro', estado: 'aguardando_aprovacao', slug: 'dm-5511', id: '2' },
      { tipo: 'csat', estado: 'agendada', slug: 'dm-5511', id: '3' },
    ];
    expect(jobCsatPendente(jobs, 'dm-5511')?.id).toBe('1');
    expect(jobCsatPendente(jobs, 'dm-outra')).toBeNull();
    expect(jobCsatPendente([], 'dm-5511')).toBeNull();
  });
});
