/**
 * Estado confirmado por chave da Caixa (plano de latência, etapa 1/O1–O3):
 * o que o servidor gravou e devolveu na resposta da mutação, aplicado sobre
 * o snapshot da fila sem esperar um refresh global. Puro, sem DOM nem rede:
 * quem busca e mescla é o componente; aqui só se decide.
 *
 * Regra de aposentadoria do overlay: ele só sai quando uma leitura
 * AUTORITATIVA começou depois da confirmação (`leituraIniciadaEm` do
 * snapshot >= `confirmadoEmMs`) — aí o servidor já leu o disco com a
 * mudança gravada. Snapshot sem `leituraIniciadaEm` (props RSC antigas)
 * não é ordenável: o overlay vale por cima e continua vigente.
 */
import type { ConversaFila, DadosFila, EsperaFila, StatusConversa } from './caixa';

export interface AtribuicaoConfirmada {
  responsavel?: string | null;
  responsavelNome?: string | null;
  departamento?: string | null;
  departamentoNome?: string | null;
  departamentoSugerido?: boolean;
}

/** Uma alteração já persistida no servidor, por chave completa da conversa. */
export interface AlteracaoConfirmada {
  chave: string;
  /** ISO do servidor: conversa vista até aqui (`lastSeen`/`visto-*`). */
  vistoEm?: string;
  /** ISO do servidor do corte de resolução; `null` explícito ao reabrir. */
  resolvidoEm?: string | null;
  status?: StatusConversa;
  atribuicao?: AtribuicaoConfirmada;
  /** Instante (ms) da confirmação: o `vistoEm`/`resolvidoEm` do servidor, ou o relógio de quem chamou ao reabrir. */
  confirmadoEmMs: number;
  /** Versão (ms) só do campo de resolução — a fusão compara campo a campo, não pelo máximo agregado. */
  resolvidoEmMs?: number;
  /** Versão (ms) só do campo de atribuição, pela mesma razão. */
  atribuicaoMs?: number;
}

export function msDe(iso: string | null | undefined): number {
  if (!iso) return Number.NaN;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : Number.NaN;
}

function textoOuInvalido(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v : null;
}

function chavesValidas(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is string => typeof x === 'string' && x.trim().length > 0))];
}

interface RespostaMutacao {
  ok?: unknown;
  aplicou?: unknown;
  slug?: unknown;
  canonico?: unknown;
  chaves?: unknown;
  vistoEm?: unknown;
  resolvidoEm?: unknown;
  /** Versão do servidor capturada DEPOIS da gravação: leitura iniciada antes dela não aposenta o overlay. */
  confirmadoEmMs?: unknown;
  atribuicao?: {
    responsavel?: unknown;
    departamento?: unknown;
    resolvidoEm?: unknown;
  } | null;
}

function comoResposta(resp: unknown): RespostaMutacao | null {
  return resp && typeof resp === 'object' ? (resp as RespostaMutacao) : null;
}

/** Versão pós-escrita do servidor, quando a rota a devolveu; senão o fallback (instante do corte ou relógio local). */
function versaoDoServidor(r: RespostaMutacao, fallback: number): number {
  return typeof r.confirmadoEmMs === 'number' && Number.isFinite(r.confirmadoEmMs) ? r.confirmadoEmMs : fallback;
}

/** Atribuição que a rota devolveu, no formato do overlay (nomes vêm da leitura seguinte, quando a rota não os traz). */
export function atribuicaoConfirmadaDe(resp: unknown): AtribuicaoConfirmada | undefined {
  const r = comoResposta(resp);
  const a = r?.atribuicao;
  if (!a || typeof a !== 'object') return undefined;
  const out: AtribuicaoConfirmada = {};
  if (a.responsavel === null || typeof a.responsavel === 'string') out.responsavel = a.responsavel;
  if (a.departamento === null || typeof a.departamento === 'string') out.departamento = a.departamento;
  return Object.keys(out).length ? out : undefined;
}

/**
 * Confirmações de um visto, já validadas contra a resposta da rota.
 * Sem `ok` ou sem `vistoEm` válido do servidor, nada se confirma (null) —
 * sucesso falso é pior que esperar a próxima leitura da fila.
 */
export function confirmacoesDeVisto(resp: unknown, chaveSolicitada: string): AlteracaoConfirmada[] | null {
  const r = comoResposta(resp);
  const vistoEm = textoOuInvalido(r?.vistoEm);
  if (!r || r.ok !== true || !vistoEm || !Number.isFinite(msDe(vistoEm))) return null;
  const chaves = chavesValidas(r.chaves);
  const lista = chaves.length ? chaves : [chaveSolicitada];
  const versao = versaoDoServidor(r, msDe(vistoEm));
  return lista.map((chave) => ({ chave, vistoEm, confirmadoEmMs: versao }));
}

export type AcaoAtribuicaoConfirmavel = 'assumir' | 'soltar' | 'resolver' | 'reabrir' | 'delegar' | 'departamento';

/**
 * Confirmações de uma ação de atribuição a partir da resposta da rota.
 * `aplicou=false` não vira presunção: a atribuição devolvida é o estado
 * persistido (reconcilia), e status/resolvidoEm só entram quando a rota os
 * devolve gravados. Resposta sem `ok` (erro HTTP/conexão) não confirma nada.
 */
export function confirmacoesDeAtribuicao(
  acao: AcaoAtribuicaoConfirmavel,
  chaveSolicitada: string,
  resp: unknown,
  agoraMs: number,
): AlteracaoConfirmada[] {
  const r = comoResposta(resp);
  if (!r || r.ok !== true) return [];
  const canonico = textoOuInvalido(r.canonico) ?? textoOuInvalido(r.slug) ?? chaveSolicitada;
  const chaves = chavesValidas(r.chaves);
  const lista = chaves.length ? chaves : [canonico];
  const atribuicao = atribuicaoConfirmadaDe(resp);

  if (acao === 'resolver') {
    const resolvidoEm =
      textoOuInvalido(r.resolvidoEm) ?? textoOuInvalido(r.atribuicao?.resolvidoEm) ?? null;
    const instante = msDe(resolvidoEm);
    const versao = versaoDoServidor(r, Number.isFinite(instante) ? instante : agoraMs);
    return lista.map((chave) => ({
      chave,
      ...(resolvidoEm ? { resolvidoEm, status: 'resolvida' as StatusConversa, resolvidoEmMs: versao } : {}),
      ...(atribuicao ? { atribuicao, atribuicaoMs: versao } : {}),
      confirmadoEmMs: versao,
    }));
  }
  if (acao === 'reabrir') {
    const versao = versaoDoServidor(r, agoraMs);
    return lista.map((chave) => ({
      chave,
      resolvidoEm: null,
      status: 'aberta' as StatusConversa,
      resolvidoEmMs: versao,
      ...(atribuicao ? { atribuicao, atribuicaoMs: versao } : {}),
      confirmadoEmMs: versao,
    }));
  }
  const versao = versaoDoServidor(r, agoraMs);
  return lista.map((chave) => ({
    chave,
    ...(atribuicao ? { atribuicao, atribuicaoMs: versao } : {}),
    confirmadoEmMs: versao,
  }));
}

/** Versão de um campo: a própria, ou o carimbo geral quando a confirmação é antiga/montada à mão. */
function versaoDoCampo(c: AlteracaoConfirmada, campo: 'resolvidoEmMs' | 'atribuicaoMs'): number {
  return c[campo] ?? c.confirmadoEmMs;
}

/**
 * Funde duas confirmações da mesma chave POR CAMPO, cada campo com a SUA
 * versão: o máximo agregado não é versão de campo nenhum (um visto@300 no
 * meio não pode fazer um resolver@100 vencer um reabrir@200 fundido depois).
 * Visto é independente (vale o maior instante); resolução vem da maior
 * versão de resolução; atribuição mescla da menor para a maior versão de
 * atribuição. O resultado carrega as versões vencedoras de cada campo,
 * então qualquer ordem sucessiva de fusões converge para o mesmo estado.
 */
export function fundirConfirmacoes(anterior: AlteracaoConfirmada, nova: AlteracaoConfirmada): AlteracaoConfirmada {
  const candidatas = [anterior, nova];

  const comVisto = candidatas.filter((c) => c.vistoEm);
  const vistoEm = comVisto.length
    ? comVisto.reduce((maior, c) => (msDe(c.vistoEm) >= msDe(maior.vistoEm) ? c : maior)).vistoEm
    : undefined;

  const comResolucao = candidatas.filter((c) => 'resolvidoEm' in c);
  const vencedoraResolucao = comResolucao.length
    ? comResolucao.reduce((maior, c) =>
        versaoDoCampo(c, 'resolvidoEmMs') >= versaoDoCampo(maior, 'resolvidoEmMs') ? c : maior,
      )
    : undefined;
  const status =
    vencedoraResolucao?.status ??
    candidatas.find((c) => c.status)?.status ??
    (vencedoraResolucao && vencedoraResolucao.resolvidoEm ? ('resolvida' as StatusConversa) : vencedoraResolucao ? ('aberta' as StatusConversa) : undefined);

  const comAtribuicao = candidatas
    .filter((c) => c.atribuicao)
    .sort((a, b) => versaoDoCampo(a, 'atribuicaoMs') - versaoDoCampo(b, 'atribuicaoMs'));
  const atribuicao = comAtribuicao.length
    ? comAtribuicao.reduce<AtribuicaoConfirmada>((acc, c) => ({ ...acc, ...c.atribuicao }), {})
    : undefined;
  const atribuicaoMs = comAtribuicao.length
    ? versaoDoCampo(comAtribuicao[comAtribuicao.length - 1], 'atribuicaoMs')
    : undefined;

  return {
    chave: nova.chave,
    ...(vistoEm ? { vistoEm } : {}),
    ...(vencedoraResolucao
      ? { resolvidoEm: vencedoraResolucao.resolvidoEm, resolvidoEmMs: versaoDoCampo(vencedoraResolucao, 'resolvidoEmMs') }
      : {}),
    ...(status ? { status } : {}),
    ...(atribuicao ? { atribuicao, atribuicaoMs } : {}),
    confirmadoEmMs: Math.max(anterior.confirmadoEmMs, nova.confirmadoEmMs),
  };
}

/**
 * Uma confirmação de resolver mantém a verde só se nenhuma mensagem do
 * cliente chegou depois do corte — inclusive as recebidas ANTES de a
 * resposta voltar (a corrida do clique demorado). `ultimaMsgCliente` é o
 * carimbo da última mensagem de cliente vista na tela, tenha ela chegado
 * quando for.
 */
export function resolvidaAposConfirmacao(resolvidoEm: string | null, ultimaMsgCliente: string | null): boolean {
  if (!resolvidoEm) return false;
  return !(ultimaMsgCliente && ultimaMsgCliente > resolvidoEm);
}

/** O pedaço confirmado de uma linha da fila, para reconciliar a conversa aberta com snapshots alheios (outra aba, refresh). */
export function confirmadoDeConversa(
  c: Pick<ConversaFila, 'status' | 'responsavel' | 'responsavelNome' | 'departamento' | 'departamentoNome' | 'departamentoSugerido'>,
): {
  resolvida: boolean;
  responsavel: string | null;
  responsavelNome: string | null;
  departamento: string | null;
  departamentoNome: string | null;
  departamentoSugerido: boolean;
} {
  return {
    resolvida: c.status === 'resolvida',
    responsavel: c.responsavel ?? null,
    responsavelNome: c.responsavelNome ?? null,
    departamento: c.departamento ?? null,
    departamentoNome: c.departamentoNome ?? null,
    departamentoSugerido: c.departamentoSugerido ?? false,
  };
}

/** Conjunto dos pendentes já vistos por um disparo de classificação (`slug|desde`). */
export function conjuntoDePendentes(esperando: ReadonlyArray<Pick<EsperaFila, 'slug' | 'desde'>>): Set<string> {
  return new Set(esperando.map((e) => `${e.slug}|${e.desde}`));
}

/**
 * Pendentes NOVOS desde o último disparo bem-sucedido. Mera remoção da
 * espera (resolver tirou a conversa da fila) não é novidade: classificar de
 * novo só reconstruiria a espera no servidor à toa — no caminho do próximo clique.
 */
export function pendentesNovos<T extends Pick<EsperaFila, 'slug' | 'desde'>>(
  esperando: ReadonlyArray<T>,
  jaDisparados: ReadonlySet<string>,
): T[] {
  return esperando.filter((e) => !jaDisparados.has(`${e.slug}|${e.desde}`));
}

/** Grava (ou funde) a confirmação no mapa de overlays, sem mutar o anterior. */
export function confirmarEm(
  overlays: Readonly<Record<string, AlteracaoConfirmada>>,
  conf: AlteracaoConfirmada,
): Record<string, AlteracaoConfirmada> {
  const anterior = overlays[conf.chave];
  return { ...overlays, [conf.chave]: anterior ? fundirConfirmacoes(anterior, conf) : conf };
}

/** Aplica uma confirmação a UMA conversa. Chave divergente não é tocada (troca rápida A→B nunca mistura). */
export function aplicarConfirmacaoNaConversa(c: ConversaFila, alt: AlteracaoConfirmada, dados?: DadosFila): ConversaFila {
  if (c.slug !== alt.chave) return c;
  let out = c;

  if (alt.vistoEm && !(c.ultimaEm && c.ultimaEm > alt.vistoEm)) {
    out = { ...out, naoLidas: 0, markedUnread: false };
  }

  if (alt.resolvidoEm) {
    // Mensagem posterior ao corte reabre na hora (o servidor decide igual em `paraConversa`).
    const reabriu = Boolean(c.ultimaEm && c.ultimaEm > alt.resolvidoEm);
    out = { ...out, status: reabriu ? 'aberta' : 'resolvida', ...(reabriu ? {} : { snoozedUntil: null }) };
  } else if (alt.resolvidoEm === null && alt.status) {
    out = { ...out, status: alt.status };
  }

  const at = alt.atribuicao;
  if (at) {
    const responsavel = at.responsavel !== undefined ? at.responsavel : out.responsavel;
    const departamento = at.departamento !== undefined ? at.departamento : out.departamento;
    const mudouDepto = departamento !== out.departamento;
    const pessoa = responsavel === out.responsavel
      ? out.responsavelNome
      : dados?.equipe?.find((p) => p.id === responsavel)?.nome ?? responsavel;
    const setor = mudouDepto
      ? dados?.departamentos.find((d) => d.id === departamento)?.nome ?? null
      : out.departamentoNome;
    out = {
      ...out,
      responsavel,
      responsavelNome: at.responsavelNome !== undefined ? at.responsavelNome : pessoa,
      departamento,
      departamentoNome: at.departamentoNome !== undefined ? at.departamentoNome : setor,
      departamentoSugerido: at.departamentoSugerido ?? (!mudouDepto && out.departamentoSugerido),
    };
  }
  return out;
}

export interface ResultadoAplicacaoOverlay {
  dados: DadosFila;
  /** Overlays que continuam valendo sobre este snapshot. */
  vigentes: Record<string, AlteracaoConfirmada>;
  /** Chaves aposentadas porque esta leitura já nasceu depois da confirmação. */
  incorporadas: string[];
}

/**
 * Aplica os overlays confirmados ao snapshot mais novo da fila. Leitura que
 * começou em ou depois de `confirmadoEmMs` é autoritativa para aquela
 * chave: o overlay sai e o snapshot vale como veio (inclusive se uma
 * mensagem nova reabriu a conversa nesse meio-tempo).
 */
export function aplicarAlteracoes(
  dados: DadosFila,
  overlays: Readonly<Record<string, AlteracaoConfirmada>>,
): ResultadoAplicacaoOverlay {
  const leituraMs = dados.leituraIniciadaEm;
  const vigentes: Record<string, AlteracaoConfirmada> = {};
  const incorporadas: string[] = [];
  const ativos: AlteracaoConfirmada[] = [];
  for (const alt of Object.values(overlays)) {
    if (leituraMs !== undefined && leituraMs >= alt.confirmadoEmMs) {
      incorporadas.push(alt.chave);
    } else {
      vigentes[alt.chave] = alt;
      ativos.push(alt);
    }
  }
  if (ativos.length === 0) return { dados, vigentes, incorporadas };

  const porChave = new Map(ativos.map((a) => [a.chave, a]));
  const conversas = dados.conversas.map((c) => {
    const alt = porChave.get(c.slug);
    return alt ? aplicarConfirmacaoNaConversa(c, alt, dados) : c;
  });
  // Esperando: corte posterior à espera aposenta a espera (como no servidor);
  // mensagem depois do corte volta a esperar normalmente.
  // A referência é a última mensagem-gatilho: espera reativada (desde antigo,
  // ultimaEm depois do corte) não sai. Texto só se algum lado não for data.
  const esperando = dados.esperando
    .filter((e: EsperaFila) => {
      const alt = porChave.get(e.slug);
      if (!alt?.resolvidoEm) return true;
      const ref = e.ultimaEm ?? e.desde;
      const refMs = msDe(ref);
      const cortMs = msDe(alt.resolvidoEm);
      const aposentada =
        Number.isFinite(refMs) && Number.isFinite(cortMs) ? refMs <= cortMs : ref <= alt.resolvidoEm;
      return !aposentada;
    })
    .map((e: EsperaFila) => {
      const alt = porChave.get(e.slug);
      if (!alt?.vistoEm || !e.temNova) return e;
      const refMs = msDe(e.ultimaEm ?? e.desde);
      const vistoMs = msDe(alt.vistoEm);
      return Number.isFinite(refMs) && Number.isFinite(vistoMs) && refMs <= vistoMs ? { ...e, temNova: false } : e;
    });
  return { dados: { ...dados, conversas, esperando }, vigentes, incorporadas };
}

/**
 * Mescla o snapshot que chegou (prop RSC ou GET) com o que já está na tela:
 * snapshot cuja leitura começou ANTES da que já foi aplicada é atrasado e
 * descartado. Sem versão dos dois lados, vale o que chegou (compat).
 */
export function mesclarSnapshotFila(atual: DadosFila | null, novo: DadosFila): DadosFila {
  if (
    atual &&
    atual.leituraIniciadaEm !== undefined &&
    novo.leituraIniciadaEm !== undefined &&
    novo.leituraIniciadaEm < atual.leituraIniciadaEm
  ) {
    return atual;
  }
  return novo;
}

/** Numeração das buscas da fila: só a resposta mais nova que a última aplicada vale. */
export function deveAplicarSnapshotFila(seq: number, ultimaAplicada: number): boolean {
  return seq > ultimaAplicada;
}

/** Assinatura do conjunto pendente (O8): quem espera e desde quando, sem ordem nem repetição. */
export function assinaturaClassificacao(esperando: ReadonlyArray<Pick<EsperaFila, 'slug' | 'desde'>>): string {
  const itens = new Set(esperando.map((e) => `${e.slug}|${e.desde}`));
  return [...itens].sort().join(';');
}

/** Classificar de novo com o mesmo conjunto pendente é repetir o POST à toa; em voo, também não. */
export function deveDispararClassificacao(assinatura: string, ultimaDisparada: string | null, emVoo: boolean): boolean {
  return !emVoo && assinatura !== ultimaDisparada;
}

export interface JobCsatResumo {
  tipo?: unknown;
  estado?: unknown;
  slug?: unknown;
  chave?: unknown;
  id?: unknown;
}

/** O job de CSAT aguardando aprovação desta conversa, se houver (O9). */
export function jobCsatPendente<T extends JobCsatResumo>(jobs: readonly T[], slug: string): T | null {
  return (
    jobs.find(
      (j) => j.tipo === 'csat' && j.estado === 'aguardando_aprovacao' && (j.slug === slug || j.chave === slug),
    ) ?? null
  );
}
