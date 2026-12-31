import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { cache } from 'react';
import {
  type AguardandoOk,
  type AtribuicaoFila,
  type ConversaFila,
  type DadosFila,
  type EntregaViva,
  type EsperaFila,
  type EventoEntrega,
  OK_VALIDO_MS,
  autoria,
} from './caixa';
import { lerContatosCrm } from './contatos-crm';
import { lerOS, previsaoAtrasada, type EstadoOS } from './os';
import { type GroupSummary, chaveDoGrupo, listGroups, resumoDoGrupo } from './data';
import { lerExpedienteWeb } from './expediente-web';
import { buildInbox, type InboxItem } from './inbox';
import { chaveDe, idDaLinhaPadrao, linhaPorId, linhasAtivas, normalizarChave, separarChave } from './linhas';
import { controlUrlDaLinha, dirDaLinha, registroDeLinhas } from './paths';
import { type Atribuicao, type Atribuicoes, DONO, lerAtribuicoes } from '@/lib/equipe/atribuicoes';
import { lerVisto } from '@/lib/equipe/visto';
import { type PendenteDepartamento, classificarPendentes } from '@/lib/equipe/classificar-departamento';
import { type Departamento, departamentosDe, lerDepartamentos, lerNomeDono } from '@/lib/equipe/departamentos';
import { canonicoGlobal, quemNoPainel } from '@/lib/equipe/quem';
import type { Quem } from '@/lib/equipe/autenticar';
import { lerUsuarios } from '@/lib/equipe/usuarios';
import { mesclarVistos, readTriage, type TriageState } from './triage';
import { veiculosEfetivos } from './veiculos';

/**
 * Dados da Caixa lidos no servidor (layout e rota). A parte pura mora em
 * `./caixa`; aqui só se junta o que vem do disco e do coletor.
 */

/** Lista de conversas uma vez por renderização: o trilho e a fila dividem a mesma leitura. */
export const conversasDaRequisicao = cache(() => listGroups());

/**
 * Resumo de UMA conversa por requisição (etapa 2): página e `generateMetadata`
 * dividem a mesma leitura direcionada, sem listar todos os históricos.
 */
export const resumoDaRequisicao = cache((chave: string): Promise<GroupSummary | null> => resumoDoGrupo(chave));

/** O mesmo para a área da equipe, com o visto do login (não lidas dele, como em `listaDaPagina`). */
export const resumoDoAtendente = cache(
  async (chave: string, login: string): Promise<GroupSummary | null> => {
    const [triage, vistoPessoal] = await Promise.all([readTriage(), lerVisto(login)]);
    return resumoDoGrupo(chave, { lastSeen: mesclarVistos(triage.lastSeen, vistoPessoal) });
  },
);

export function paraEspera(i: InboxItem): EsperaFila {
  return {
    slug: i.slug,
    linha: i.linha,
    nome: i.groupName,
    motivo: i.reason,
    de: i.who,
    previa: i.preview,
    desde: i.waitingSince,
    ultimaEm: i.timestamp,
    ...(i.temNova !== undefined ? { temNova: i.temNova } : {}),
  };
}

/** Irmãos de DM pela chave canônica: uma passagem O(n), nunca filter por conversa. */
function irmaosPorCanonico(chaves: Iterable<string>, canonicoDe: (k: string) => string): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const k of new Set(chaves)) {
    const c = canonicoDe(k);
    const lista = m.get(c);
    if (lista) lista.push(k);
    else m.set(c, [k]);
  }
  return m;
}

/** O que a atribuição precisa para virar nome na lista. Lido uma vez por fila. */
export interface ContextoAtribuicao {
  atribuicoes: Atribuicoes;
  departamentos: Departamento[];
  /** OS-lite por chave (Feature 5); opcional para contextos antigos/testes. */
  os?: Record<string, EstadoOS>;
  /** Nome do dono na assinatura e na lista ("Dono" quando o responsável é `@dono`). */
  nomeDono: string;
  /** Login → nome da conta. Sem conta (apagada), o login aparece no lugar do nome. */
  nomeDe: ReadonlyMap<string, string>;
  contasAtivas?: { id: string; nome: string }[];
}

export async function contextoAtribuicao(): Promise<ContextoAtribuicao> {
  const [atribuicoes, departamentos, nomeDono, usuarios, os] = await Promise.all([
    lerAtribuicoes(),
    lerDepartamentos(),
    lerNomeDono(),
    lerUsuarios(),
    lerOS(),
  ]);
  const contasAtivas = usuarios.filter((u) => u.ativo).map((u) => ({ id: u.login, nome: u.nome }));
  return { atribuicoes, departamentos, nomeDono, nomeDe: new Map(usuarios.map((u) => [u.login, u.nome])), os, contasAtivas };
}

export function destinosDelegacao(ctx: ContextoAtribuicao, eu: string) {
  const contas = (ctx.contasAtivas ?? []).filter((u) => u.id !== eu);
  return eu === DONO ? contas : [...contas, { id: DONO, nome: ctx.nomeDono }];
}

/** A atribuição da conversa (chave = slug canônico) em nomes. Departamento apagado vira "nenhum". */
export function atribuicaoDaConversa(chave: string, ctx: ContextoAtribuicao): AtribuicaoFila {
  const a: Atribuicao | undefined = ctx.atribuicoes[normalizarChave(chave, registroDeLinhas())];
  const dep = a?.departamento ? ctx.departamentos.find((d) => d.id === a.departamento) : undefined;
  const responsavel = a?.responsavel ?? null;
  return {
    departamento: dep?.id ?? null,
    departamentoNome: dep?.nome ?? null,
    departamentoSugerido: dep !== undefined && a?.origemDepartamento === 'ia',
    responsavel,
    responsavelNome: responsavel === null ? null : responsavel === DONO ? ctx.nomeDono : (ctx.nomeDe.get(responsavel) ?? responsavel),
  };
}

/** `chave` é o slug canônico da conversa (na lista do dono, o próprio slug). */
export function paraConversa(
  g: GroupSummary,
  ctx: ContextoAtribuicao,
  chave: string = g.slug,
  triage?: TriageState,
  agoraMs: number = Date.now(),
  placas?: string[],
  irmaosChaves?: readonly string[],
): ConversaFila {
  const chaveCompleta = chaveDoGrupo(g);
  const snoozedRaw = triage?.snoozedUntil[chaveCompleta] ?? null;
  const snoozeExpired =
    snoozedRaw !== null &&
    ((Number.isFinite(Date.parse(snoozedRaw)) && Date.parse(snoozedRaw) <= agoraMs) ||
      Boolean(g.lastTimestamp && g.lastTimestamp > snoozedRaw));
  const snoozedUntil = snoozeExpired ? null : snoozedRaw;
  const rawStatus = triage?.status[chaveCompleta];
  const resolved = triage?.resolved[chaveCompleta];
  const reopenedAfterResolve = Boolean(resolved && g.lastTimestamp && g.lastTimestamp > resolved);
  // 'pendente'/'aberta' explícitos vencem um corte `resolved` antigo ainda gravado ao lado
  // (estado legado de antes da sincronização em setStatus): quem pôs pendente já reabriu.
  const status =
    snoozedUntil
      ? 'adiada'
      : rawStatus === 'adiada'
        ? 'aberta'
        : rawStatus === 'pendente' || rawStatus === 'aberta'
          ? rawStatus
          : rawStatus === 'resolvida' || (resolved && !reopenedAfterResolve)
          ? reopenedAfterResolve
            ? 'aberta'
            : 'resolvida'
          : rawStatus ?? 'aberta';
  const markedUnread = Boolean(
    triage?.markedUnread[chaveCompleta] || irmaosChaves?.some((k) => triage?.markedUnread[k]),
  );
  const linhaRec = linhaPorId(g.linha ?? idDaLinhaPadrao(registroDeLinhas()), registroDeLinhas());
  const os = ctx.os?.[chaveCompleta] ?? ctx.os?.[chave] ?? null;
  return {
    slug: chaveCompleta,
    linha: g.linha ?? linhaRec?.id,
    linhaRotulo: linhaRec?.rotulo ?? null,
    linhaCor: linhaRec?.cor ?? null,
    nome: g.name,
    avatarPath: g.avatarPath,
    previa: g.lastPreview,
    previaDaEquipe: g.lastAuthor?.fromMe === true,
    ultimaEm: g.lastTimestamp,
    ...(g.capturaDesde ? { capturaDesde: g.capturaDesde } : {}),
    naoLidas: markedUnread ? Math.max(1, g.unread) : g.unread,
    fixada: Boolean(g.pinned),
    silenciada: Boolean(g.muted),
    arquivada: Boolean(g.archived),
    etiquetas: g.etiquetas ?? [],
...(placas && placas.length > 0 ? { placas } : {}),
    osEtapa: os?.etapa ?? null,
    osPrevisaoEm: os?.previsaoEm ?? null,
    osAtrasada: previsaoAtrasada(os, agoraMs),
    status,
    snoozedUntil,
    markedUnread,
    ...atribuicaoDaConversa(chave, ctx),
  };
}

/**
 * Prévia da última mensagem com a autoria de quem olha. O resumo achata todo
 * envio da própria conta como "Você" (data.ts não sabe quem lê); com o carimbo
 * de `lastAuthor`, a autoria é aplicada aqui: "Você" só no envio do próprio
 * leitor, o nome da conta nos envios dos colegas e "Loja" na conta
 * compartilhada (celular, web ou envio sem login).
 */
function previaPorLeitor(g: GroupSummary, eu: string, ctx: ContextoAtribuicao): string | null {
  const carimbo = g.lastAuthor;
  if (!carimbo || !g.lastPreview) return g.lastPreview;
  const equipe = [{ id: DONO, nome: ctx.nomeDono }, ...[...ctx.nomeDe].map(([id, nome]) => ({ id, nome }))];
  const autor = autoria(carimbo, process.env.PANEL_USER?.trim() || null, false, { eu, equipe });
  // O prefixo achatado é sempre "Você" (ver `nomeEPrevia` em data.ts); só ele muda por leitor.
  return autor ? g.lastPreview.replace(/^Você(?=: |$)/, autor.quem) : g.lastPreview;
}

export interface IaDaCaixa {
  entregas: EntregaViva[];
  aguardandoOk: AguardandoOk[];
}

/** Coletor fora do ar não pode segurar a tela: a fila da IA some, o resto aparece. */
const ESPERA_COLETOR_MS = 1500;

async function entregasVivas(): Promise<EntregaViva[]> {
  // Uma consulta por linha ativa, fundidas: linha fora do ar some da lista
  // (como o coletor único some hoje), sem derrubar as demais.
  const registro = registroDeLinhas();
  const porLinha = await Promise.all(
    linhasAtivas(registro).map(async (linha): Promise<EntregaViva[]> => {
      try {
        const res = await fetch(`${controlUrlDaLinha(linha.id, registro)}/entregas`, { cache: 'no-store', signal: AbortSignal.timeout(ESPERA_COLETOR_MS) });
        if (!res.ok) return [];
        const data = (await res.json()) as { entregas?: Array<Partial<EntregaViva>> };
        return (data.entregas ?? [])
          .filter((e): e is EntregaViva => typeof e.ticket === 'string' && typeof e.slug === 'string' && typeof e.estado === 'string')
          .map((e) => ({
            ticket: e.ticket,
            // O coletor reporta o slug puro da linha dele; a Caixa trabalha com a chave.
            slug: chaveDe(linha.id, e.slug, registro),
            estado: e.estado,
            enviados: Number(e.enviados) || 0,
            total: Number(e.total) || 0,
            entregarEm: String(e.entregarEm ?? ''),
          }));
      } catch {
        return [];
      }
    }),
  );
  return porLinha.flat();
}

async function perguntasPendentes(): Promise<AguardandoOk[]> {
  return [];
}

/**
 * Conversa de apoio para uma espera cujo slug (canônico) não está na lista. Sem ela, a espera
 * não acharia a atribuição, que fica no slug canônico. Não entra em "Paradas" nem muda a espera.
 */
function conversaDeApoio(slug: string, nome: string, ctx: ContextoAtribuicao): ConversaFila {
  const os = ctx.os?.[slug] ?? null;
  return {
    slug,
    linha: slug.includes('--') ? slug.slice(0, slug.indexOf('--')) : idDaLinhaPadrao(registroDeLinhas()),
    nome,
    avatarPath: null,
    previa: null,
    ultimaEm: null,
    naoLidas: 0,
    fixada: false,
    silenciada: false,
    arquivada: false,
    etiquetas: [],
    osEtapa: os?.etapa ?? null,
    osPrevisaoEm: os?.previsaoEm ?? null,
    osAtrasada: previsaoAtrasada(os),
    ...atribuicaoDaConversa(slug, ctx),
  };
}

/** A lista mais as esperas que não estão nela (ver `conversaDeApoio`). */
function comEsperasSemConversa(
  conversas: ConversaFila[],
  inbox: InboxItem[],
  ctx: ContextoAtribuicao,
  canonicoDe: (slug: string) => string = (s) => s,
): ConversaFila[] {
  const listadas = new Set(conversas.map((c) => c.slug));
  const apoio = inbox
    .filter((i) => !listadas.has(i.slug))
    .map((i) => ({ ...conversaDeApoio(i.slug, i.groupName, ctx), ...atribuicaoDaConversa(canonicoDe(i.slug), ctx) }));
  return apoio.length ? [...conversas, ...apoio] : conversas;
}

/** Placas normalizadas por id de contato no CRM (chip e busca da lista). */
async function placasDoCrm(): Promise<Map<string, string[]>> {
  const mapa = new Map<string, string[]>();
  const crm = await lerContatosCrm().catch(() => null);
  if (!crm) return mapa;
  for (const [id, contato] of Object.entries(crm)) {
    const placas = veiculosEfetivos(contato)
      .map((v) => v.placaNormalizada)
      .filter(Boolean);
    if (placas.length > 0) mapa.set(id, placas);
  }
  return mapa;
}

/** Metas de SLA (min de expediente) por departamento id, só dos que têm meta. */
function metasSla(deptos: ReadonlyArray<{ id: string; metaPrimeiraRespostaMin?: number }>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const d of deptos) {
    if (d.metaPrimeiraRespostaMin && d.metaPrimeiraRespostaMin > 0) out[d.id] = d.metaPrimeiraRespostaMin;
  }
  return out;
}

/** Fila do dono: quem espera, as conversas e o que a IA está fazendo. */
/**
 * Quem olha a Caixa da área do dono: o dono (`@dono`) ou a conta com acesso de administrador
 * que entrou. Atribuição e "Você" gravam o login dela, então a Caixa precisa usar o mesmo.
 * `donoLogin` é quem aparece como "Você" nas mensagens enviadas pelo painel.
 */
export function identidadeDaCaixa(
  quem: Pick<Quem, 'papel' | 'login'> | null,
  panelUser: string | null,
): { eu: string; donoLogin: string | null } {
  if (!quem || quem.papel === 'dono') return { eu: DONO, donoLogin: panelUser };
  return { eu: quem.login, donoLogin: quem.login };
}

export async function quemOlhaACaixa(): Promise<{ eu: string; donoLogin: string | null }> {
  const quem = await quemNoPainel().catch(() => null);
  return identidadeDaCaixa(quem, process.env.PANEL_USER?.trim() || null);
}

function linhasDaInstalacao(): Array<{ id: string; rotulo: string; cor: string; ultimos4: string }> {
  return linhasAtivas(registroDeLinhas()).map((l) => ({ id: l.id, rotulo: l.rotulo, cor: l.cor, ultimos4: l.ultimos4 }));
}

export async function filaDoDono(eu: string = DONO): Promise<DadosFila> {
  // O3/obs3: a versão da leitura nasce ANTES de qualquer leitura; `geradoEm` (fim) é o relógio da tela.
  const inicioLeitura = Date.now();
  const grupos = await conversasDaRequisicao();
  const [inbox, ia, ctx, canonicoDe, triage, placasPorId, expediente] = await Promise.all([
    buildInbox({ grupos, priorizarNovas: true }),
    iaDaCaixa(),
    contextoAtribuicao(),
    canonicoGlobal(),
    readTriage(),
    placasDoCrm(),
    lerExpedienteWeb().catch(() => null),
  ]);
  const agora = Date.now();
  const placasDe = (chave: string, slug: string, canonico: string) =>
    placasPorId.get(chave) ?? placasPorId.get(slug) ?? placasPorId.get(canonico);
  const porCanonico = irmaosPorCanonico(
    grupos.map((g) => chaveDoGrupo(g)),
    canonicoDe,
  );
  const dados: DadosFila = {
    esperando: inbox.map(paraEspera),
    // A lista do dono não agrupa DM partida, mas a atribuição mora no slug canônico (onde as rotas gravam):
    // os dois lados mostram o mesmo responsável e departamento.
    conversas: comEsperasSemConversa(
      grupos.map((g) => {
        const canonico = canonicoDe(chaveDoGrupo(g));
        const irmaos = [...new Set([canonico, ...(porCanonico.get(canonico) ?? [])])];
        const conversa = paraConversa({ ...g, lastPreview: previaPorLeitor(g, eu, ctx) }, ctx, canonico, triage, agora, placasDe(chaveDoGrupo(g), g.slug, canonico), irmaos);
        conversa.silenciadaNoPainel = Boolean(triage.muted[conversa.slug]);
        return conversa;
      }),
      inbox,
      ctx,
      canonicoDe,
    ),
    entregas: ia.entregas,
    aguardandoOk: ia.aguardandoOk,
    eu,
    equipe: destinosDelegacao(ctx, eu),
    departamentos: ctx.departamentos.map(({ id, nome }) => ({ id, nome })),
    // O dono escolhe qualquer departamento: todos são dele. Admin vê os seus, como na equipe.
    meusDepartamentos: eu === DONO ? ctx.departamentos.map((d) => d.id) : departamentosDe(ctx.departamentos, eu),
    geradoEm: agora,
    leituraIniciadaEm: inicioLeitura,
    linhas: linhasDaInstalacao(),
    slaMetas: metasSla(ctx.departamentos),
    expediente,
  };
  // O adiamento reorganiza a fila do dono. A equipe continua vendo as próprias pendências.
  const adiadas = new Set(dados.conversas.filter((c) => c.status === 'adiada').map((c) => c.slug));
  dados.esperando = dados.esperando.filter((e) => !adiadas.has(e.slug));
  // Leitura pura: classificar (que grava a sugestão da IA) é o POST explícito
  // `classificarEsperandoDoDono`, chamado pela UI — nunca efeito de um GET.
  return dados;
}

/**
 * Fila de quem atende: só os chats liberados. O "silenciado" é organização do
 * dono e não tira ninguém da fila; a DM partida em telefone × LID é uma conversa só.
 * `eu` é o login de quem atende (alimenta a vista Minhas).
 */
export async function filaDaEquipe(
  chats: ReadonlySet<string>,
  canonicoDe: (slug: string) => string,
  lista: GroupSummary[],
  eu: string,
): Promise<DadosFila> {
  const inicioLeitura = Date.now();
  const [inbox, ctx, triage, placasPorId, expediente] = await Promise.all([
    buildInbox({ slugs: chats, ignorarSilenciados: true, canonicoDe, priorizarNovas: true }),
    contextoAtribuicao(),
    readTriage(),
    placasDoCrm(),
    lerExpedienteWeb().catch(() => null),
  ]);
  const agora = Date.now();
  const porCanonico = irmaosPorCanonico(
    [...chats, ...lista.map((g) => chaveDoGrupo(g))],
    canonicoDe,
  );
  const dados: DadosFila = {
    esperando: inbox.map(paraEspera),
    // Atribuição no slug canônico (o mesmo da espera): DM partida (telefone × LID) é uma conversa só.
    conversas: comEsperasSemConversa(
      lista.map((g) => {
        const canonico = canonicoDe(chaveDoGrupo(g));
        const irmaos = [...new Set([canonico, ...(porCanonico.get(canonico) ?? [])])];
        return paraConversa(
          { ...g, lastPreview: previaPorLeitor(g, eu, ctx) },
          ctx,
          canonico,
          triage,
          agora,
          placasPorId.get(chaveDoGrupo(g)) ?? (chaveDoGrupo(g) === g.slug ? placasPorId.get(g.slug) : undefined) ?? placasPorId.get(canonico),
          irmaos,
        );
      }),
      inbox,
      ctx,
      canonicoDe,
    ),
    entregas: [],
    aguardandoOk: [],
    eu,
    equipe: destinosDelegacao(ctx, eu),
    departamentos: ctx.departamentos.map(({ id, nome }) => ({ id, nome })),
    meusDepartamentos: departamentosDe(ctx.departamentos, eu),
    geradoEm: Date.now(),
    leituraIniciadaEm: inicioLeitura,
    linhas: linhasDaInstalacao(),
    slaMetas: metasSla(ctx.departamentos),
    expediente,
  };
  // Leitura pura (idem `filaDoDono`): a classificação mora no POST explícito da equipe.
  return dados;
}

/**
 * Caminho explícito de escrita da sugestão de departamento da IA: monta a espera
 * no servidor (canônica, só os chats de quem chamou) e classifica em segundo plano.
 * Chamado pelos POSTs `/api/caixa/classificar` e `/api/atendimento/classificar`,
 * disparados pela UI ao montar/ atualizar a fila — os GETs da fila não escrevem nada.
 * `classificarPendentes` não lança por conversa; uma falha ao montar a espera
 * propaga para quem chamou tratar (o POST a engole: a fila segue sem sugestão).
 */
export async function classificarEsperandoDoDono(): Promise<void> {
  const [inbox, canonicoDe] = await Promise.all([buildInbox({ priorizarNovas: true }), canonicoGlobal()]);
  const pendentes: PendenteDepartamento[] = inbox.map((i) => ({ slug: canonicoDe(i.slug), desde: i.waitingSince }));
  await classificarPendentes(pendentes);
}

export async function classificarEsperandoDaEquipe(
  chats: ReadonlySet<string>,
  canonicoDe: (slug: string) => string,
): Promise<void> {
  // Slugs já canônicos (agruparConversas), como na espera de `filaDaEquipe`.
  const inbox = await buildInbox({ slugs: chats, ignorarSilenciados: true, canonicoDe, priorizarNovas: true });
  const pendentes: PendenteDepartamento[] = inbox.map((i) => ({ slug: i.slug, desde: i.waitingSince }));
  await classificarPendentes(pendentes);
}

/** Atribuição da conversa aberta, pronta para a tela: nomes, departamentos e quem pode receber. */
export interface DadosAtribuicaoConversa {
  /** Login de quem olha, ou `@dono`. */
  eu: string;
  inicial: AtribuicaoFila;
  departamentos: { id: string; nome: string }[];
  /** Contas ativas e o dono, sem quem está olhando (para delegar). */
  equipe: { id: string; nome: string }[];
}

/** `chave` é o slug canônico da conversa (`canonicoGlobal` no dono, `canonicoDe` na equipe). */
export async function atribuicaoDaConversaAberta(chave: string, eu: string): Promise<DadosAtribuicaoConversa> {
  const ctx = await contextoAtribuicao();
  return {
    eu,
    inicial: atribuicaoDaConversa(chave, ctx),
    equipe: destinosDelegacao(ctx, eu),
    departamentos: ctx.departamentos.map(({ id, nome }) => ({ id, nome })),
  };
}

/** O que a IA está fazendo agora: entregas na fila e perguntas esperando o OK. */
export async function iaDaCaixa(): Promise<IaDaCaixa> {
  const [entregas, aguardandoOk] = await Promise.all([entregasVivas(), perguntasPendentes().catch(() => [])]);
  return { entregas, aguardandoOk };
}

/** O registro de entregas só cresce: lê o fim dele (o bastante para semanas de conversa). */
const TETO_REGISTRO = 4 * 1024 * 1024;

async function fimDoRegistro(caminho: string, tamanho: number): Promise<string> {
  const h = await open(caminho, 'r');
  try {
    const inicio = Math.max(0, tamanho - TETO_REGISTRO);
    const buf = Buffer.alloc(tamanho - inicio);
    await h.read(buf, 0, buf.length, inicio);
    const texto = buf.toString('utf8');
    // Começou no meio de uma linha: descarta o pedaço.
    return inicio > 0 ? texto.slice(texto.indexOf('\n') + 1) : texto;
  } finally {
    await h.close();
  }
}

function paraEvento(linha: string): EventoEntrega | null {
  try {
    const e = JSON.parse(linha) as Partial<EventoEntrega>;
    if (typeof e.slug !== 'string' || typeof e.ticket !== 'string' || typeof e.estado !== 'string' || typeof e.ts !== 'string') return null;
    return {
      ts: e.ts,
      ticket: e.ticket,
      slug: e.slug,
      estado: e.estado,
      motivo: typeof e.motivo === 'string' ? e.motivo : null,
      enviados: Number(e.enviados) || 0,
      total: Number(e.total) || 0,
      iniciadoEm: typeof e.iniciadoEm === 'string' ? e.iniciadoEm : null,
    };
  } catch {
    return null; // linha cortada no meio da escrita
  }
}

/** Leitura guardada até o registro mudar de tamanho ou de data: a conversa consulta a cada 10 s. */
const registrosPorCaminho = new Map<string, { mtimeMs: number; size: number; eventos: EventoEntrega[] }>();

/**
 * Transições das entregas da IA numa conversa, desde um instante (o registro
 * que o coletor grava). Aceita a chave completa ou o slug legado: lê o
 * `.entregas.jsonl` da linha da conversa e filtra pelo slug puro dentro dele.
 */
export async function eventosDaConversa(chaveOuSlug: string, desde = ''): Promise<EventoEntrega[]> {
  const registroLinhas = registroDeLinhas();
  const { linha, slug } = separarChave(normalizarChave(chaveOuSlug, registroLinhas), registroLinhas);
  const caminho = join(dirDaLinha(linha, registroLinhas), '.entregas.jsonl');
  let cache = registrosPorCaminho.get(caminho);
  try {
    const st = await stat(caminho);
    if (!cache || cache.mtimeMs !== st.mtimeMs || cache.size !== st.size) {
      const eventos = (await fimDoRegistro(caminho, st.size))
        .split('\n')
        .map(paraEvento)
        .filter((e): e is EventoEntrega => e !== null);
      cache = { mtimeMs: st.mtimeMs, size: st.size, eventos };
      registrosPorCaminho.set(caminho, cache);
    }
  } catch {
    return [];
  }
  return cache.eventos.filter((e) => e.slug === slug && (!desde || e.ts >= desde));
}
