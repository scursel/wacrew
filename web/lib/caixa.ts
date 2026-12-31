/**
 * Contas da Caixa (fila, conversa e painel do cliente). Puras, sem `node:*`:
 * servem ao servidor, ao cliente e aos testes. Datas sempre no fuso de Brasília,
 * para o HTML do servidor bater com o do navegador.
 */
import type { ExpedienteWebConfig } from './expediente-comum';
import { formatarPlaca, placaCasa } from './placa';
import { avaliarSlaPrimeiraResposta, type NivelSla } from './sla';
import type { Veiculo } from './veiculos';

const FUSO = 'America/Sao_Paulo';
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const MESES_LONGOS = [
  'janeiro',
  'fevereiro',
  'março',
  'abril',
  'maio',
  'junho',
  'julho',
  'agosto',
  'setembro',
  'outubro',
  'novembro',
  'dezembro',
];
const DIA_MS = 24 * 60 * 60_000;

// ── Fila ──────────────────────────────────────────────────────────────────

/**
 * Vistas da Caixa. Fila: espera sem responsável. Esperando: a espera de qualquer um.
 * Departamento: conversas dos departamentos escolhidos (ou dos da pessoa). Minhas: as de
 * quem olha. Com a IA: só o dono. Todas: conversas diretas, com grupos disponíveis pelo filtro de tipo.
 */
export type VistaFila = 'fila' | 'esperando' | 'departamento' | 'minhas' | 'ia' | 'resolvidas' | 'adiadas' | 'nao_lidas' | 'todas';
export type StatusConversa = 'aberta' | 'pendente' | 'adiada' | 'resolvida';
export type FiltroTipoConversa = 'todos' | 'dm' | 'grupo';
export type OrdenacaoFila = 'recente' | 'espera' | 'nome';

export function tipoPadrao(vista: VistaFila): FiltroTipoConversa {
  return vista === 'todas' ? 'dm' : 'todos';
}

/** Departamento e responsável de uma conversa (vêm da atribuição; sem dados, ficam vazios). */
export interface AtribuicaoFila {
  departamento: string | null;
  departamentoNome: string | null;
  /** O departamento foi sugerido pela IA e ninguém confirmou ainda. */
  departamentoSugerido: boolean;
  /** Login do atendente ou `@dono`. */
  responsavel: string | null;
  responsavelNome: string | null;
}

/** Quem espera resposta: o recorte serializável do item da caixa de entrada. */
export interface EsperaFila {
  slug: string;
  /** Linha da conversa (multi-linha); ausente = padrão (montagens antigas). */
  linha?: string;
  nome: string;
  motivo: 'client-waiting' | 'mentioned';
  /** Quem escreveu a mensagem que abriu a espera. */
  de: string;
  previa: string;
  /** ISO do começo da espera. */
  desde: string;
  /** ISO da última mensagem-gatilho (para priorizar msg nova e reativar Paradas). */
  ultimaEm?: string;
  /** true quando há mensagem nova desde o visto efetivo (ou markedUnread). */
  temNova?: boolean;
}

/** Uma conversa da lista completa: o recorte serializável do resumo do chat. */
export interface ConversaFila extends AtribuicaoFila {
  /** Chave completa da conversa (`<linha>--<slug>` fora da padrão; slug puro nela). */
  slug: string;
  /** Linha de WhatsApp da conversa (multi-linha). */
  linha?: string;
  linhaRotulo?: string | null;
  linhaCor?: string | null;
  nome: string;
  avatarPath: string | null;
  /** "Quem: texto" da última mensagem. */
  previa: string | null;
  previaDaEquipe?: boolean;
  ultimaEm: string | null;
  /** Grupo com captura ligada e ainda sem mensagem: quando a captura começou (entra na ordem por aqui). */
  capturaDesde?: string | null;
  naoLidas: number;
  fixada: boolean;
  silenciada: boolean;
  /** O menu do WACrew só controla o silêncio da triagem, independente do WhatsApp. */
  silenciadaNoPainel?: boolean;
  arquivada: boolean;
  etiquetas: string[];
  /** Placas normalizadas dos veículos do cliente (busca da lista aceita placa). */
  placas?: string[];
  /** Etapa atual da OS-lite (Feature 5); null = sem OS aberta. */
  osEtapa?: string | null;
  osPrevisaoEm?: string | null;
  osAtrasada?: boolean;
  status?: StatusConversa;
  snoozedUntil?: string | null;
  markedUnread?: boolean;
}

/** Entrega viva da fila de envio humanizado (agendada ou saindo). */
export interface EntregaViva {
  ticket: string;
  slug: string;
  linha?: string;
  estado: string;
  enviados: number;
  total: number;
  /** ISO de quando a digitação começa. */
  entregarEm: string;
}

/** Pergunta que a triagem preparou e que espera o "ok N" do operador. */
export interface AguardandoOk {
  slug: string;
  n: number;
  texto: string;
  /** ISO de quando a passada da triagem gravou a pergunta. */
  desde: string;
}

/** O que a fila recebe do servidor (na montagem e a cada atualização). */
export interface DadosFila {
  esperando: EsperaFila[];
  conversas: ConversaFila[];
  entregas: EntregaViva[];
  aguardandoOk: AguardandoOk[];
  /** Quem olha a Caixa: login do atendente ou `@dono`. Alimenta Minhas. */
  eu: string;
  /** Destinatários permitidos na delegação pela lista, sem quem está atendendo. */
  equipe?: { id: string; nome: string }[];
  /** Departamentos cadastrados (id e nome), para o seletor da vista Departamento. */
  departamentos: { id: string; nome: string }[];
  /** Ids dos departamentos em que a pessoa está; a vista Departamento usa eles por padrão. */
  meusDepartamentos: string[];
  /** Relógio do servidor: a primeira pintura usa ele, sem diferença na hidratação. */
  geradoEm: number;
  /**
   * Instante (ms) em que a leitura deste snapshot COMEÇOU no servidor,
   * capturado antes de qualquer leitura de disco. É a versão que ordena
   * snapshots (O3): só uma leitura nascida depois de uma confirmação pode
   * aposentá-la. Ausente em snapshots antigos/montados à mão.
   */
  leituraIniciadaEm?: number;
  /** Linhas da instalação (só >1 muda a tela: filtro/selo; ausente = 1 linha como hoje). */
  linhas?: Array<{ id: string; rotulo: string; cor: string; ultimos4: string }>;
  /** Meta de primeira resposta (min de expediente) por departamento id → minutos, para a cor do SLA. */
  slaMetas?: Record<string, number>;
  /** Expediente da linha, para a espera comercial do SLA. */
  expediente?: ExpedienteWebConfig | null;
}

export type EstadoIa =
  | { tipo: 'entregando'; atual: number; total: number; enviados: number }
  | { tipo: 'agendado'; hora: string }
  | { tipo: 'ok'; n: number };

export interface LinhaFila extends AtribuicaoFila {
  slug: string;
  /** Linha da conversa (multi-linha); o selo só aparece com >1 linha. */
  linha?: string;
  linhaRotulo?: string | null;
  linhaCor?: string | null;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** A primeira etiqueta do chat (a linha mostra uma só). */
  etiqueta: string | null;
  /** Placa formatada do veículo principal, para o chip da linha; null sem veículo com placa. */
  placaPrincipal?: string | null;
/** Etapa da OS-lite (Feature 5) para o chip da linha; null sem OS aberta. */
  osEtapa?: string | null;
  osPrevisaoEm?: string | null;
  osAtrasada?: boolean;
  /** Nível do SLA de primeira resposta do departamento da conversa; ausente sem meta. */
  slaNivel?: NivelSla | null;
  /** % da meta consumida (espera comercial); null sem meta. */
  slaPct?: number | null;
  /** Meta do departamento em minutos de expediente; null sem meta. */
  slaMetaMin?: number | null;
  mencao: boolean;
  /** ISO do começo da espera; o anel é calculado com o relógio de quem mostra. */
  esperaDesde: string | null;
  /** Situação do atendimento em Todas, independente das mensagens não lidas. */
  atendimento?: 'fila' | 'esperando' | 'parada' | 'adiada' | 'resolvida';
  ia: EstadoIa | null;
  /** Na linha de Esperando: número da pergunta da triagem que ainda espera o "ok N". */
  aguardaOk: number | null;
  previa: { de: string | null; texto: string } | null;
  naoLidas: number;
  silenciada: boolean;
  ultimaEm: string | null;
  /** Destaque verde: mensagem nova desde o visto (ou markedUnread). */
  temMsgNova?: boolean;
}

export type IdSecao = 'esperando' | 'paradas' | 'ia' | 'fixadas' | 'conversas' | 'arquivadas';

export interface SecaoFila {
  id: IdSecao;
  titulo: string;
  linhas: LinhaFila[];
  /** Quantas conversas a seção tem, mesmo recolhida. */
  total: number;
  /** Arquivadas e paradas: fechadas até abrir ou filtrar. */
  recolhida?: boolean;
}

export interface Fila {
  secoes: SecaoFila[];
  /** Totais das vistas, sem filtro (vão no seletor). Fila e Minhas não contam as paradas, como Esperando. */
  contagens: { esperando: number; ia: number; fila: number; minhas: number };
  /** Esperando/não-lidas por linha (badges do filtro de linha), sem o filtro aplicado. */
  contagensPorLinha?: Record<string, { esperando: number; naoLidas: number }>;
  /** Esperando você mais com a IA. */
  abertas: number;
  /** Slugs das linhas visíveis, na ordem da tela. */
  ordem: string[];
}

/** Pergunta da triagem mais velha que isso não prende mais a conversa na seção da IA. */
export const OK_VALIDO_MS = 7 * DIA_MS;
/** Espera sem resposta há mais que isso sai do topo de Esperando: vai para "Paradas", recolhida. */
export const ESPERA_PARADA_MS = 7 * DIA_MS;

const TITULO: Record<IdSecao, string> = {
  esperando: 'Esperando você',
  paradas: 'Paradas há mais de 7 dias',
  ia: 'Com a IA',
  fixadas: 'Fixadas',
  conversas: 'Conversas',
  arquivadas: 'Arquivadas',
};

export const VISTAS_FILA: readonly VistaFila[] = ['fila', 'esperando', 'departamento', 'minhas', 'ia', 'resolvidas', 'adiadas', 'nao_lidas', 'todas'];

/** Vistas que só o dono enxerga (chips da Caixa). Sem ele, a vista salva cairia numa lista vazia. */
const VISTAS_SO_DONO: ReadonlySet<VistaFila> = new Set<VistaFila>(['ia', 'adiadas', 'resolvidas']);

/** A vista salva no navegador; "Com a IA", "Adiadas" e "Resolvidas" só existem para o dono. */
export function vistaSalva(valor: string | null, dono: boolean): VistaFila | null {
  const v = VISTAS_FILA.find((x) => x === valor);
  return v === undefined || (!dono && VISTAS_SO_DONO.has(v)) ? null : v;
}

/**
 * Assumir aparece quando a conversa não é de quem olha (ou é de outro colega) e a IA
 * não está no autônomo: a IA autônoma não some da barra só por ter responsável. Resolvida
 * (verde) não oferece assumir.
 */
export function podeAssumirConversa({ verde, meu, autonomo }: { verde: boolean; meu: boolean; autonomo: boolean }): boolean {
  return !verde && (!meu || autonomo);
}

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

/** Ordena esperas: msg nova no topo (por ultimaEm desc), depois desde mais antigo, menção por último. */
export function compararEspera(
  a: { temNova?: boolean; ultimaEm?: string | null; desde: string; mencao?: boolean },
  b: { temNova?: boolean; ultimaEm?: string | null; desde: string; mencao?: boolean },
): number {
  if (Boolean(a.temNova) !== Boolean(b.temNova)) return a.temNova ? -1 : 1;
  if (a.temNova && b.temNova) {
    const d = Date.parse(b.ultimaEm ?? b.desde) - Date.parse(a.ultimaEm ?? a.desde);
    if (d !== 0) return d;
  }
  const porDesde = Date.parse(a.desde) - Date.parse(b.desde);
  if (porDesde !== 0) return porDesde;
  if (Boolean(a.mencao) !== Boolean(b.mencao)) return a.mencao ? -1 : 1;
  return 0;
}

/** Mídia na prévia vem como "[áudio]": mostra só "áudio". */
function semColchetes(texto: string): string {
  return texto.replace(/^\[([^\]]+)\]$/, '$1');
}

/** "Fulano: texto" (a prévia da lista de conversas) → quem e o quê. */
export function dividirPrevia(previa: string | null | undefined, nome?: string): { de: string | null; texto: string } | null {
  if (!previa) return null;
  const i = nome && previa.startsWith(`${nome}: `) ? nome.length : previa.indexOf(': ');
  const de = i > 0 ? previa.slice(0, i) : null;
  const resto = i > 0 ? previa.slice(i + 2) : previa;
  return { de, texto: semColchetes(resto) };
}

export function rotuloEstadoIa(ia: EstadoIa): string {
  if (ia.tipo === 'entregando') return `entregando ${ia.atual}/${ia.total}`;
  if (ia.tipo === 'agendado') return `agendado ${ia.hora}`;
  return 'espera seu OK';
}

function estadoDaEntrega(e: EntregaViva): EstadoIa | null {
  if (e.estado === 'entregando') {
    const total = Math.max(1, e.total);
    return { tipo: 'entregando', atual: Math.min(total, e.enviados + 1), total, enviados: e.enviados };
  }
  if (e.estado === 'agendado') return { tipo: 'agendado', hora: horaCurta(e.entregarEm) };
  return null;
}

const ORDEM_IA: Record<EstadoIa['tipo'], number> = { entregando: 0, ok: 1, agendado: 2 };

/**
 * Monta a lista da Caixa para uma vista. `entrada.meusDepartamentos` e `opts.eu` vêm de
 * `DadosFila` (quem olha). Vista Departamento: `opts.departamento` (o seletor) ou, sem ele,
 * `meusDepartamentos`; sem nenhum dos dois, a vista fica vazia. Minhas: só com `opts.eu`.
 */
export function montarFila(
  entrada: {
    esperando: EsperaFila[];
    conversas: ConversaFila[];
    entregas: EntregaViva[];
    aguardandoOk: AguardandoOk[];
    meusDepartamentos?: string[];
  },
  opts: {
    vista: VistaFila;
    filtro?: string;
    arquivadasAbertas?: boolean;
    paradasAbertas?: boolean;
    agoraMs?: number;
    /** Login de quem olha, ou `@dono`. */
    eu?: string;
    /** Departamento escolhido no seletor da vista Departamento. */
    departamento?: string;
    /** Filtro de tipo (DM vs grupo). */
    tipo?: FiltroTipoConversa;
    /** Filtro de múltiplas etiquetas (a conversa precisa ter todas as selecionadas). */
    etiquetas?: string[];
    /** Ordenação da lista. */
    ordenacao?: OrdenacaoFila;
    /** Filtro de linha (multi-linha): id da linha ou 'todas'. */
    linha?: string;
    /** Metas de SLA por departamento (min de expediente) e expediente da linha. */
    slaMetas?: ReadonlyMap<string, number> | Record<string, number>;
    expediente?: ExpedienteWebConfig | null;
  },
): Fila {
  const porSlug = new Map(entrada.conversas.map((c) => [c.slug, c]));
  const eu = opts.eu ?? '';

  // SLA do departamento: só quando a conversa tem departamento COM meta.
  const slaDaEspera = (slug: string, esperaDesde: string): Pick<LinhaFila, 'slaNivel' | 'slaPct' | 'slaMetaMin'> => {
    const dept = porSlug.get(slug)?.departamento ?? null;
    const metas = opts.slaMetas;
    if (!dept || !metas) return {};
    const meta = metas instanceof Map ? metas.get(dept) : (metas as Record<string, number>)[dept];
    if (!meta || meta <= 0) return {};
    const av = avaliarSlaPrimeiraResposta(esperaDesde, opts.agoraMs ?? Date.now(), opts.expediente ?? null, meta);
    return {
      slaNivel: av.nivel,
      slaPct: av.pct !== null ? Math.round(av.pct) : null,
      slaMetaMin: meta,
    };
  };

  const base = (slug: string, nomeReserva?: string): LinhaFila => {
    const c = porSlug.get(slug);
    const puro = slug.includes('--') ? slug.slice(slug.indexOf('--') + 2) : slug;
    const previa = dividirPrevia(c?.previa, c?.nome);
    // Numa DM, o título já identifica o cliente. Um colega pode ter o mesmo nome.
    if (previa && puro.startsWith('dm-') && !c?.previaDaEquipe && previa.de === c?.nome) previa.de = null;
    return {
      slug,
      linha: c?.linha ?? (slug.includes('--') ? slug.slice(0, slug.indexOf('--')) : 'principal'),
      linhaRotulo: c?.linhaRotulo ?? null,
      linhaCor: c?.linhaCor ?? null,
      nome: c?.nome ?? nomeReserva ?? slug,
      tipo: puro.startsWith('dm-') ? 'dm' : 'grupo',
      avatarPath: c?.avatarPath ?? null,
      etiqueta: c?.etiquetas[0] ?? null,
      placaPrincipal: c?.placas?.[0] ? formatarPlaca(c.placas[0]) : null,
      osEtapa: c?.osEtapa ?? null,
      osPrevisaoEm: c?.osPrevisaoEm ?? null,
      osAtrasada: c?.osAtrasada ?? false,
      mencao: false,
      esperaDesde: null,
      ia: null,
      aguardaOk: null,
      previa,
      naoLidas: c?.markedUnread ? Math.max(1, c.naoLidas) : c?.naoLidas ?? 0,
      silenciada: Boolean(c?.silenciada || c?.silenciadaNoPainel),
      ultimaEm: c?.ultimaEm ?? c?.capturaDesde ?? null,
      temMsgNova: false,
      departamento: c?.departamento ?? null,
      departamentoNome: c?.departamentoNome ?? null,
      departamentoSugerido: c?.departamentoSugerido ?? false,
      responsavel: c?.responsavel ?? null,
      responsavelNome: c?.responsavelNome ?? null,
    };
  };

  // Pergunta da triagem que ainda espera o "ok N" (a mais nova por chat, dentro da validade).
  const okPorSlug = new Map<string, AguardandoOk>();
  for (const ok of entrada.aguardandoOk) {
    if (opts.agoraMs !== undefined && opts.agoraMs - Date.parse(ok.desde) > OK_VALIDO_MS) continue;
    const atual = okPorSlug.get(ok.slug);
    if (!atual || ok.desde > atual.desde) okPorSlug.set(ok.slug, ok);
  }
  const esperaPorSlug = new Map(entrada.esperando.map((e) => [e.slug, e]));

  // Com a IA: entrega saindo ou agendada, ou pergunta esperando o OK. Pergunta mais antiga que
  // a espera ficou para trás (o cliente escreveu depois): a conversa não está com a IA.
  const ia = new Map<string, LinhaFila>();
  for (const e of entrada.entregas) {
    const estado = estadoDaEntrega(e);
    if (!estado || ia.has(e.slug)) continue;
    ia.set(e.slug, { ...base(e.slug), ia: estado });
  }
  for (const ok of okPorSlug.values()) {
    const espera = esperaPorSlug.get(ok.slug);
    if (ia.has(ok.slug) || (espera && ok.desde < espera.desde)) continue;
    ia.set(ok.slug, { ...base(ok.slug), ia: { tipo: 'ok', n: ok.n }, previa: { de: 'IA', texto: ok.texto } });
  }
  const linhasIa = [...ia.values()].sort((a, b) => {
    const da = a.ia as EstadoIa;
    const db = b.ia as EstadoIa;
    if (ORDEM_IA[da.tipo] !== ORDEM_IA[db.tipo]) return ORDEM_IA[da.tipo] - ORDEM_IA[db.tipo];
    if (da.tipo === 'agendado' && db.tipo === 'agendado') return da.hora.localeCompare(db.hora);
    return 0;
  });

  // Esperando você: só a entrega viva (a resposta já está saindo) tira a conversa daqui. Com
  // pergunta da triagem pendente, a linha fica e ganha a marca do OK. Mais antigo primeiro, mas
  // só o que ainda dá para salvar: espera de mais de 7 dias vai para "Paradas", recolhida no fim.
  // Parada pela última msg (reativa quem voltou a escrever sem zerar o tempo sem retorno).
  const comEntrega = new Set(entrada.entregas.filter((e) => estadoDaEntrega(e)).map((e) => e.slug));
  const esperaViva = entrada.esperando.filter((e) => !comEntrega.has(e.slug));
  const refParada = (e: EsperaFila) => e.ultimaEm ?? e.desde;
  const parada = (e: EsperaFila) =>
    opts.agoraMs !== undefined && opts.agoraMs - Date.parse(refParada(e)) > ESPERA_PARADA_MS;
  const linhaDaEspera = (e: EsperaFila): LinhaFila => {
    const linhaBase = base(e.slug, e.nome);
    return {
      ...linhaBase,
      ...slaDaEspera(e.slug, e.desde),
      mencao: e.motivo === 'mentioned',
      esperaDesde: e.desde,
      aguardaOk: okPorSlug.get(e.slug)?.n ?? null,
      previa: { de: linhaBase.tipo === 'dm' ? null : e.de, texto: semColchetes(e.previa) },
      temMsgNova: Boolean(e.temNova),
      naoLidas: e.temNova ? Math.max(1, linhaBase.naoLidas) : linhaBase.naoLidas,
    };
  };
  const linhasEspera = esperaViva
    .filter((e) => !parada(e))
    .sort((a, b) => compararEspera({ ...a, mencao: a.motivo === 'mentioned' }, { ...b, mencao: b.motivo === 'mentioned' }))
    .map(linhaDaEspera);
  const linhasParadas = esperaViva
    .filter(parada)
    .sort((a, b) => {
      if (Boolean(a.temNova) !== Boolean(b.temNova)) return a.temNova ? -1 : 1;
      return Date.parse(b.desde) - Date.parse(a.desde);
    })
    .map(linhaDaEspera);
  const slugsEspera = new Set(linhasEspera.map((l) => l.slug));
  const novasPorSlug = new Set(esperaViva.filter((e) => e.temNova).map((e) => e.slug));

  const q = normalizar(opts.filtro ?? '');
  const tipoFiltro = !opts.tipo || opts.tipo === 'todos' ? tipoPadrao(opts.vista) : opts.tipo;
  const tagsFiltro = (opts.etiquetas ?? []).map(normalizar).filter(Boolean);
  const casa = (l: LinhaFila) => {
    if (opts.linha && opts.linha !== 'todas' && (l.linha ?? 'principal') !== opts.linha) return false;
    if (tipoFiltro !== 'todos' && l.tipo !== tipoFiltro) return false;
    const convTags = porSlug.get(l.slug)?.etiquetas ?? [];
    if (tagsFiltro.length > 0) {
      const set = new Set(convTags.map(normalizar));
      if (!tagsFiltro.every((t) => set.has(t))) return false;
    }
    // Placa nas duas grafias (antiga/Mercosul) casa do mesmo jeito.
    if ((porSlug.get(l.slug)?.placas ?? []).some((p) => placaCasa(opts.filtro ?? '', p))) return true;
    return !q || normalizar(l.nome).includes(q) || convTags.some((et) => normalizar(et).includes(q));
  };

  const secoes: SecaoFila[] = [];
  const secao = (id: IdSecao, linhas: LinhaFila[]) => {
    const visiveis = linhas.filter(casa);
    secoes.push({ id, titulo: TITULO[id], linhas: visiveis, total: visiveis.length });
  };
  /** Seção que fica fechada até abrir ou filtrar; sem nenhuma conversa, nem aparece. */
  const recolhivel = (id: IdSecao, linhas: LinhaFila[], aberta: boolean | undefined) => {
    const visiveis = linhas.filter(casa);
    if (visiveis.length === 0) return;
    const recolhida = !q && !aberta;
    secoes.push({ id, titulo: TITULO[id], linhas: recolhida ? [] : visiveis, total: visiveis.length, recolhida });
  };

  // Fila: a espera de quem ninguém assumiu (com as paradas recolhidas, como em Esperando).
  const livres = (l: LinhaFila) => l.responsavel === null;
  const filaLivre = linhasEspera.filter(livres).length;
  const minhasTotal = entrada.conversas.filter((c) => c.responsavel === eu).length;

  if (opts.vista === 'esperando') {
    secao('esperando', linhasEspera);
    recolhivel('paradas', linhasParadas, opts.paradasAbertas);
  } else if (opts.vista === 'fila') {
    secao('esperando', linhasEspera.filter(livres));
    recolhivel('paradas', linhasParadas.filter(livres), opts.paradasAbertas);
  } else if (opts.vista === 'ia') secao('ia', linhasIa);
  else {
    // Lista do WhatsApp, pela última mensagem, com a espera (até a parada) e a IA na própria
    // linha. Fixadas em cima e arquivadas no fim. Minhas e Departamento usam a mesma
    // lista, filtrada por quem responde a conversa ou por departamento.
    const esperaPorSlugViva = new Map(esperaViva.map((e) => [e.slug, e]));
    const atendimento = (linha: LinhaFila, espera?: EsperaFila): LinhaFila['atendimento'] => {
      if (opts.vista !== 'todas') return;
      if (espera) {
        if (parada(espera)) return 'parada';
        return livres(linha) ? 'fila' : 'esperando';
      }
      const status = porSlug.get(linha.slug)?.status;
      if (status === 'adiada' || status === 'resolvida') return status;
    };
    const completa = (slug: string, nomeReserva?: string): LinhaFila => {
      const linha = base(slug, nomeReserva);
      const e = esperaPorSlugViva.get(slug);
      const doIa = ia.get(slug);
      return {
        ...linha,
        atendimento: atendimento(linha, e),
        ...(e ? slaDaEspera(slug, e.desde) : {}),
        ...(e
          ? {
              mencao: e.motivo === 'mentioned',
              esperaDesde: e.desde,
              aguardaOk: okPorSlug.get(slug)?.n ?? null,
              temMsgNova: Boolean(e.temNova),
              naoLidas: e.temNova ? Math.max(1, linha.naoLidas) : linha.naoLidas,
            }
          : {}),
        ...(doIa ? { ia: doIa.ia } : {}),
      };
    };
    const recente = (a: LinhaFila, b: LinhaFila) => (b.ultimaEm ?? '').localeCompare(a.ultimaEm ?? '');
    const porEspera = (a: LinhaFila, b: LinhaFila) => {
      if (a.esperaDesde && b.esperaDesde) {
        const ea = esperaPorSlugViva.get(a.slug);
        const eb = esperaPorSlugViva.get(b.slug);
        return compararEspera(
          {
            temNova: ea?.temNova ?? a.temMsgNova,
            ultimaEm: ea?.ultimaEm ?? a.ultimaEm,
            desde: a.esperaDesde,
            mencao: a.mencao,
          },
          {
            temNova: eb?.temNova ?? b.temMsgNova,
            ultimaEm: eb?.ultimaEm ?? b.ultimaEm,
            desde: b.esperaDesde,
            mencao: b.mencao,
          },
        );
      }
      if (a.esperaDesde) return -1;
      if (b.esperaDesde) return 1;
      return recente(a, b);
    };
    const porNome = (a: LinhaFila, b: LinhaFila) => a.nome.localeCompare(b.nome, 'pt-BR');
    const comparador = opts.ordenacao === 'espera' ? porEspera : opts.ordenacao === 'nome' ? porNome : recente;
    /** Seções da lista do tempo, só das conversas que `quer`; `extra` (fora da lista) entra só em Todas. */
    const linhaDoTempo = (quer: (c: ConversaFila) => boolean, extra: LinhaFila[] = []) => {
      const ativas = entrada.conversas.filter((c) => !c.arquivada && quer(c));
      secao('fixadas', ativas.filter((c) => c.fixada).map((c) => completa(c.slug)).sort(comparador));
      secao('conversas', [...ativas.filter((c) => !c.fixada).map((c) => completa(c.slug)), ...extra].sort(comparador));
      recolhivel(
        'arquivadas',
        entrada.conversas.filter((c) => c.arquivada && quer(c)).map((c) => completa(c.slug)).sort(comparador),
        opts.arquivadasAbertas ?? opts.vista === 'todas',
      );
      // Seção sem nenhuma conversa (ou sem resultado no filtro) some.
      for (let i = secoes.length - 1; i >= 0; i--) {
        const s = secoes[i] as SecaoFila;
        if (s.total === 0) secoes.splice(i, 1);
      }
    };

    if (opts.vista === 'minhas') {
      linhaDoTempo((c) => c.responsavel === eu);
    } else if (opts.vista === 'departamento') {
      const deptos = opts.departamento ? [opts.departamento] : (entrada.meusDepartamentos ?? []);
      linhaDoTempo((c) => c.departamento !== null && deptos.includes(c.departamento));
    } else if (opts.vista === 'resolvidas') {
      linhaDoTempo((c) => c.status === 'resolvida');
    } else if (opts.vista === 'adiadas') {
      linhaDoTempo((c) => c.status === 'adiada');
    } else if (opts.vista === 'nao_lidas') {
      linhaDoTempo(
        (c) => c.naoLidas > 0 || Boolean(c.markedUnread) || Boolean(esperaPorSlugViva.get(c.slug)?.temNova),
      );
    } else {
      const naLista = new Set(entrada.conversas.map((c) => c.slug));
      const foraDaLista = [...new Set([...esperaViva.map((e) => e.slug), ...ia.keys()])]
        .filter((slug) => !naLista.has(slug))
        // Conversa que não veio na lista (raro): entra na linha do tempo pela espera.
        .map((slug) => {
          const e = esperaPorSlugViva.get(slug);
          return { ...completa(slug, e?.nome), ultimaEm: e?.ultimaEm ?? e?.desde ?? null };
        });
      linhaDoTempo(() => true, foraDaLista);
    }
  }

  const contagensPorLinha: Record<string, { esperando: number; naoLidas: number }> = {};
  for (const e of entrada.esperando) {
    const id = e.linha ?? (e.slug.includes('--') ? e.slug.slice(0, e.slug.indexOf('--')) : 'principal');
    (contagensPorLinha[id] ??= { esperando: 0, naoLidas: 0 }).esperando += 1;
  }
  for (const c of entrada.conversas) {
    const id = c.linha ?? 'principal';
    (contagensPorLinha[id] ??= { esperando: 0, naoLidas: 0 }).naoLidas += novasPorSlug.has(c.slug)
      ? Math.max(1, c.naoLidas)
      : c.naoLidas;
  }
  return {
    secoes,
    contagens: { esperando: linhasEspera.length, ia: linhasIa.length, fila: filaLivre, minhas: minhasTotal },
    contagensPorLinha,
    abertas: new Set([...slugsEspera, ...linhasIa.map((l) => l.slug)]).size,
    ordem: secoes.flatMap((s) => s.linhas.map((l) => l.slug)),
  };
}

// ── Conversa ──────────────────────────────────────────────────────────────

export type Identidade = 'celular' | 'web' | 'painel' | 'equipe' | 'ia' | 'meta' | 'voce';

export interface Autoria {
  id: Identidade;
  quem: string;
  via: string | null;
}

/**
 * Quem escreveu uma mensagem da própria conta. `ator: painel` é envio pelo
 * painel (o operador, quando o login é o dele, ou alguém da equipe); a origem
 * diz se saiu do celular, do WhatsApp Web ou da IA da Meta. O que o coletor
 * mandou só é da IA quando a mensagem está ligada a uma entrega da fila
 * (`daEntrega`). Sem login, a conta compartilhada é "Loja" para a equipe,
 * inclusive para administradores que abriram a área do dono.
 */
export function autoria(
  m: { fromMe?: boolean; origem?: string; ator?: string; usuario?: string },
  donoLogin: string | null,
  daEntrega = false,
  leitor?: Pick<DadosFila, 'eu' | 'equipe'>,
): Autoria | null {
  if (!m.fromMe) return null;
  const eu = leitor?.eu ?? '@dono';
  const quem = eu === '@dono' ? 'Você' : 'Loja';
  if (m.ator === 'painel') {
    if (!m.usuario) return { id: 'painel', quem, via: 'pelo painel' };
    const id = m.usuario === donoLogin ? '@dono' : m.usuario;
    if (id === eu) return { id: 'painel', quem: 'Você', via: 'pelo painel' };
    const nome = leitor?.equipe?.find((u) => u.id === id)?.nome.trim() || m.usuario;
    return { id: 'equipe', quem: nome, via: 'pelo painel' };
  }
  if (m.origem === 'celular') return { id: 'celular', quem, via: 'pelo celular' };
  if (m.origem === 'web') return { id: 'web', quem, via: 'pelo WhatsApp Web' };
  if (m.origem === 'ia_meta') return { id: 'meta', quem: 'IA da Meta', via: 'em nome da conta' };
  if (m.origem === 'coletor' && daEntrega) return { id: 'ia', quem: 'IA', via: 'pelo agente' };
  return { id: 'voce', quem, via: null };
}

const SEQUENCIA_MS = 5 * 60_000;

type Encadeavel = { sender: string; timestamp: string; type: string; fromMe?: boolean; origem?: string; ator?: string; usuario?: string };

function chaveAutor(m: Encadeavel, donoLogin: string | null): string {
  const a = autoria(m, donoLogin);
  // Duas contas podem ter o mesmo nome de exibição.
  return a ? `eu:${a.id}:${m.ator === 'painel' ? m.usuario ?? '' : ''}` : `de:${m.sender}`;
}

/** A mensagem `b` continua o bloco de `a` (mesmo autor, mesmo dia, menos de 5 min)? */
export function continuaSequencia(a: Encadeavel | undefined, b: Encadeavel, donoLogin: string | null): boolean {
  if (!a || a.type === 'call' || b.type === 'call') return false;
  if (chaveDia(a.timestamp) !== chaveDia(b.timestamp)) return false;
  const dt = Date.parse(b.timestamp) - Date.parse(a.timestamp);
  if (!(dt >= 0 && dt < SEQUENCIA_MS)) return false;
  return chaveAutor(a, donoLogin) === chaveAutor(b, donoLogin);
}

export function agruparReacoes(
  reacoes: Array<{ emoji: string; by: string; fromMe: boolean }>,
): Array<{ emoji: string; n: number; quem: string[] }> {
  const porEmoji = new Map<string, { emoji: string; n: number; quem: string[] }>();
  for (const r of reacoes) {
    const g = porEmoji.get(r.emoji) ?? { emoji: r.emoji, n: 0, quem: [] };
    g.n += 1;
    g.quem.push(r.fromMe ? 'você' : r.by);
    porEmoji.set(r.emoji, g);
  }
  return [...porEmoji.values()];
}

/** Transição de uma entrega da fila de envio humanizado (uma linha do registro de entregas). */
export interface EventoEntrega {
  ts: string;
  ticket: string;
  slug: string;
  estado: string;
  motivo: string | null;
  enviados: number;
  total: number;
  iniciadoEm: string | null;
}

export interface BalaoDaIa {
  ticket: string;
  n: number;
  total: number;
}

export interface AvisoEntrega {
  ts: string;
  ticket: string;
  texto: string;
}

const TERMINAIS = new Set(['entregue', 'interrompido', 'cancelado']);
/** Folga entre o relógio do coletor e o horário que o WhatsApp dá à mensagem. */
const FOLGA_ANTES_MS = 5_000;
const FOLGA_DEPOIS_MS = 10_000;

function oQueNaoSaiu(enviados: number, total: number): string {
  if (enviados === 0) return total === 1 ? 'Nada saiu.' : `Os ${total} balões não saíram.`;
  const resto = total - enviados;
  return resto === 1 ? 'O outro não saiu.' : `Os outros ${resto} não saíram.`;
}

function textoDoAviso(e: EventoEntrega): string | null {
  const resto = e.total - e.enviados;
  if (resto <= 0) return null;
  const antes = `antes do ${e.enviados + 1}º balão`;
  if (e.estado === 'cancelado') {
    if (e.motivo === 'substituido') {
      return e.enviados > 0 ? `Resposta da IA trocada por outra ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}` : null;
    }
    return `Entrega cancelada ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  }
  if (e.estado !== 'interrompido') return null;
  if (e.motivo === 'mensagem_nova') return `Entrega interrompida: chegou mensagem nova ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  if (e.motivo === 'operador_respondeu') return `Entrega interrompida: você respondeu ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
  return `Entrega interrompida ${antes}. ${oQueNaoSaiu(e.enviados, e.total)}`;
}

/**
 * Liga as mensagens da IA (origem do próprio coletor, fora do painel) às
 * entregas da fila: cada balão ganha "n de total" pela ordem dentro da janela
 * da entrega, e entrega interrompida ou cancelada vira um aviso na conversa.
 */
export function ligarEntregas(
  mensagens: Array<{ id: string; timestamp: string; fromMe?: boolean; origem?: string; ator?: string }>,
  eventos: EventoEntrega[],
  agoraMs: number,
): { baloes: Record<string, BalaoDaIa>; avisos: AvisoEntrega[] } {
  const daIa = mensagens
    .filter((m) => m.fromMe && m.origem === 'coletor' && !m.ator)
    .map((m) => ({ id: m.id, t: Date.parse(m.timestamp) }))
    .filter((m) => Number.isFinite(m.t))
    .sort((a, b) => a.t - b.t);

  const porTicket = new Map<string, EventoEntrega[]>();
  for (const e of eventos) porTicket.set(e.ticket, [...(porTicket.get(e.ticket) ?? []), e]);

  const baloes: Record<string, BalaoDaIa> = {};
  const avisos: AvisoEntrega[] = [];
  const usados = new Set<string>();
  for (const [ticket, lista] of porTicket) {
    const ordem = [...lista].sort((a, b) => a.ts.localeCompare(b.ts));
    const fim = ordem.find((e) => TERMINAIS.has(e.estado));
    const ultimo = fim ?? ordem.at(-1);
    if (!ultimo) continue;
    if (fim) {
      const texto = textoDoAviso(fim);
      if (texto) avisos.push({ ts: fim.ts, ticket, texto });
    }
    const iniciado = ordem.find((e) => e.iniciadoEm)?.iniciadoEm ?? ordem.find((e) => e.estado === 'entregando')?.ts;
    if (!iniciado) continue;
    const de = Date.parse(iniciado) - FOLGA_ANTES_MS;
    const ate = fim ? Date.parse(fim.ts) + FOLGA_DEPOIS_MS : agoraMs;
    const limite = fim ? fim.enviados : Number.POSITIVE_INFINITY;
    const dentro = daIa.filter((m) => !usados.has(m.id) && m.t >= de && m.t <= ate).slice(0, limite);
    dentro.forEach((m, i) => {
      usados.add(m.id);
      baloes[m.id] = { ticket, n: i + 1, total: Math.max(ultimo.total, dentro.length) };
    });
  }
  avisos.sort((a, b) => a.ts.localeCompare(b.ts));
  return { baloes, avisos };
}

/** Rótulo de um bloco de balões seguidos da mesma entrega: "1 de 3 balões" ou "1–3 de 3 balões". */
export function rotuloDosBaloes(bloco: BalaoDaIa[]): string {
  const primeiro = bloco[0];
  const ultimo = bloco.at(-1);
  if (!primeiro || !ultimo) return '';
  if (primeiro.total === 1) return '1 balão';
  const faixa = bloco.length === 1 ? String(primeiro.n) : `${primeiro.n}–${ultimo.n}`;
  return `${faixa} de ${primeiro.total} balões`;
}

/**
 * Blocos da linha do tempo: quem continua o bloco da mensagem anterior (sem
 * nome nem avatar) e, no começo de cada bloco da IA, o rótulo da entrega. Um
 * aviso no meio quebra o bloco; balão de outra entrega abre bloco novo.
 */
export function blocosDaConversa(
  itens: Array<{ tipo: 'msg'; m: Encadeavel & { id: string } } | { tipo: 'aviso' }>,
  baloes: Record<string, BalaoDaIa>,
  donoLogin: string | null,
): { continua: Set<string>; rotulos: Record<string, { texto: string; ticket: string }> } {
  const continua = new Set<string>();
  const rotulos: Record<string, { texto: string; ticket: string }> = {};
  let bloco: { id: string; baloes: BalaoDaIa[] } | null = null;
  const fechar = () => {
    const primeiro = bloco?.baloes[0];
    if (bloco && primeiro) rotulos[bloco.id] = { texto: rotuloDosBaloes(bloco.baloes), ticket: primeiro.ticket };
  };
  itens.forEach((item, i) => {
    if (item.tipo !== 'msg') {
      fechar();
      bloco = null;
      return;
    }
    const anterior = itens[i - 1];
    const prev = anterior?.tipo === 'msg' ? anterior.m : undefined;
    const b = baloes[item.m.id];
    const atual = bloco as { id: string; baloes: BalaoDaIa[] } | null;
    const segue = continuaSequencia(prev, item.m, donoLogin);
    if (segue && atual && (b ? atual.baloes[0]?.ticket === b.ticket : atual.baloes.length === 0)) {
      continua.add(item.m.id);
      if (b) atual.baloes.push(b);
      return;
    }
    fechar();
    bloco = { id: item.m.id, baloes: b ? [b] : [] };
  });
  fechar();
  return { continua, rotulos };
}

/** Jid para responder: o da última mensagem que tem um (a chamada sintética vem sem). */
export function ultimoGroupJid(mensagens: Array<{ groupJid?: string | null }>): string | null {
  for (let i = mensagens.length - 1; i >= 0; i--) {
    const jid = mensagens[i]?.groupJid;
    if (jid) return jid;
  }
  return null;
}

// ── Painel do cliente ────────────────────────────────────────────────────

export interface Pessoa {
  id: string;
  nome: string;
  papel: 'me' | 'team' | 'client';
  mensagens: number;
  ultimaEm: string;
  /** JID de quem escreveu por último, com o domínio (`@lid` ou `@s.whatsapp.net`): a menção precisa dele. */
  jid: string;
}

/**
 * Quem escreveu na conversa (fora a própria conta), mais ativo primeiro. A
 * `chave` junta os ids da mesma pessoa (LID e telefone); por padrão, o id é a
 * chave.
 */
/** JID sem o sufixo de aparelho: `5511…:12@s.whatsapp.net` vira `5511…@s.whatsapp.net`. */
function jidDe(sender: string): string {
  const [user = '', dominio] = sender.split('@');
  const base = user.split(':')[0] ?? '';
  return dominio === undefined ? base : `${base}@${dominio}`;
}

/** Nome que serve de exibição: não vazio, não "desconhecido" nem um id numérico cru. */
function nomeLegivel(s: string | undefined): boolean {
  const t = (s ?? '').trim();
  return t.length > 0 && t !== 'desconhecido' && !/^\d{6,}$/.test(t);
}

/** Extensão do arquivo de áudio gravado, casada com o mimeType (Safari grava mp4, Chrome webm ou ogg). */
export function extensaoDoAudio(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

export function pessoasDaConversa(
  registros: Array<{ sender: string; senderName: string; timestamp: string; fromMe?: boolean }>,
  opts: {
    papel: (id: string) => Pessoa['papel'];
    nome: (senderName: string, id: string) => string;
    chave?: (id: string) => string;
  },
): Pessoa[] {
  const chave = opts.chave ?? ((id: string) => id);
  const porPessoa = new Map<string, Pessoa>();
  // Pessoas cujo nome já veio de uma mensagem com nome de verdade: o primeiro placeholder não fica para sempre.
  const comNomeReal = new Set<string>();
  for (const r of registros) {
    if (r.fromMe) continue;
    const id = (r.sender.split('@')[0] ?? '').split(':')[0] ?? '';
    if (!id) continue;
    const k = chave(id);
    const jid = jidDe(r.sender);
    const nomeReal = nomeLegivel(r.senderName);
    const p = porPessoa.get(k);
    if (p) {
      p.mensagens += 1;
      if (r.timestamp > p.ultimaEm) {
        p.ultimaEm = r.timestamp;
        p.jid = jid;
      }
      if (nomeReal && !comNomeReal.has(k)) {
        p.nome = opts.nome(r.senderName, id);
        comNomeReal.add(k);
      }
    } else {
      porPessoa.set(k, { id: k, nome: opts.nome(r.senderName, id), papel: opts.papel(id), mensagens: 1, ultimaEm: r.timestamp, jid });
      if (nomeReal) comNomeReal.add(k);
    }
  }
  return [...porPessoa.values()]
    .filter((p) => p.papel !== 'me')
    .sort((a, b) => b.mensagens - a.mensagens || a.nome.localeCompare(b.nome, 'pt-BR'));
}

const TIPOS_MIDIA = new Set(['image', 'video', 'gif', 'sticker', 'audio', 'document']);

export interface MidiaResumo {
  id: string;
  tipo: string;
  mediaPath: string;
  timestamp: string;
}

export function midiaDaConversa(
  registros: Array<{ id: string; type: string; mediaPath: string | null; timestamp: string }>,
  limite = 9,
): { total: number; recentes: MidiaResumo[] } {
  const midias = registros.filter((r) => TIPOS_MIDIA.has(r.type) && r.mediaPath);
  return {
    total: midias.length,
    recentes: midias
      .slice(-limite)
      .reverse()
      .map((r) => ({ id: r.id, tipo: r.type, mediaPath: r.mediaPath as string, timestamp: r.timestamp })),
  };
}

export type Tom = 'ok' | 'neutro' | 'warn' | 'danger';

function mesAno(ymd: string): string {
  return `${MESES[Number(ymd.slice(5, 7)) - 1] ?? ''} ${ymd.slice(0, 4)}`;
}

/** "conversa desde mar 2025" pela primeira mensagem, quando há registro. */
export function desdeQuando(primeiraMensagem: string | null): string | null {
  if (!primeiraMensagem) return null;
  const dia = chaveDia(primeiraMensagem);
  return dia ? `conversa desde ${mesAno(dia)}` : null;
}

// ── Datas (Brasília) ─────────────────────────────────────────────────────

const FMT_DIA = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const FMT_HORA = new Intl.DateTimeFormat('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false });

/** YYYY-MM-DD do instante em Brasília ("" se inválido). */
export function chaveDia(iso: string): string {
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : FMT_DIA.format(t);
}

export function horaCurta(iso: string | null | undefined): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  return Number.isNaN(t) ? '' : FMT_HORA.format(t);
}

/** Hora se for hoje, "ontem", ou a data curta (com ano se não for o ano corrente). */
export function quandoCurto(iso: string | null | undefined, agoraMs: number): string {
  if (!iso) return '';
  const dia = chaveDia(iso);
  if (!dia) return '';
  const hoje = FMT_DIA.format(agoraMs);
  if (dia === hoje) return horaCurta(iso);
  if (dia === FMT_DIA.format(agoraMs - DIA_MS)) return 'ontem';
  const curta = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  return dia.slice(0, 4) === hoje.slice(0, 4) ? curta : `${curta}/${dia.slice(2, 4)}`;
}

/** Separador de dia da conversa: "hoje", "ontem", "12 de agosto" (com ano se for outro). */
export function rotuloDia(iso: string, agoraMs: number): string {
  const dia = chaveDia(iso);
  if (!dia) return '';
  const hoje = FMT_DIA.format(agoraMs);
  if (dia === hoje) return 'hoje';
  if (dia === FMT_DIA.format(agoraMs - DIA_MS)) return 'ontem';
  const base = `${Number(dia.slice(8, 10))} de ${MESES_LONGOS[Number(dia.slice(5, 7)) - 1] ?? ''}`;
  return dia.slice(0, 4) === hoje.slice(0, 4) ? base : `${base} de ${dia.slice(0, 4)}`;
}

// ── Dados do painel do cliente (montados no servidor) ────────────────────

export interface PainelCliente {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** "conversa desde ago 2026", quando há registro. */
  desde: string | null;
  pessoas: Pessoa[];
  midia: { total: number; recentes: MidiaResumo[] };
  /** Veículos do cliente na ficha (visível aos dois papéis). */
  veiculos: Veiculo[];
  /** O que só o dono vê: organização da conversa. Nulo na área da equipe. */
  dono: null | {
    etiquetas: string[];
    conhecidas: string[];
    autonomo: boolean;
    copiloto: boolean;
    silenciado: boolean;
  };
}
