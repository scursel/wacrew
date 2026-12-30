/**
 * Contas da tabela de clientes: atividade por dia, rótulos de data, filtros,
 * ordenação e totais. Puro e sem `node:*`: o servidor monta as linhas e o
 * navegador filtra e ordena com as mesmas funções. Datas sempre em Brasília.
 */
import { hhmm, minutosBrt } from './agenda-semana';
import { esperaParada } from './clientes-ordem';

const DIA_MS = 86_400_000;
const OFFSET_MS = 3 * 3_600_000;
/** Dias da coluna de atividade. */
export const DIAS_ATIVIDADE = 30;
const SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

/** O que as contas da tabela leem de cada cliente. */
export interface LinhaCliente {
  slug: string;
  nome: string;
  tipo: 'grupo' | 'dm';
  etiquetas: string[];
  aguardando: boolean;
  waitingMs: number;
  silenciado: boolean;
  ultimaTimestamp: string | null;
  temMsgNova?: boolean;
  ultimaEsperaEm?: string | null;
  /** Mensagens do cliente nos últimos 30 dias. */
  msgsCliente30d: number;
  /** Orçamentos enviados: no autocenter, quem recebeu orçamento é cliente. */
  orcamentos?: number;
}

/** Dias desde a época, contados na meia-noite de Brasília. */
function diaNum(ms: number): number {
  return Math.floor((ms - OFFSET_MS) / DIA_MS);
}

/**
 * Mensagens por dia de Brasília nos últimos `dias` dias, do mais antigo para hoje
 * (o último valor é hoje). Futuro e data inválida ficam de fora.
 */
export function atividadeDiaria(
  mensagens: ReadonlyArray<{ timestamp: string }>,
  agoraMs: number,
  dias = DIAS_ATIVIDADE,
): number[] {
  const out = new Array<number>(dias).fill(0);
  const hoje = diaNum(agoraMs);
  for (const m of mensagens) {
    const ts = Date.parse(m.timestamp);
    if (Number.isNaN(ts) || ts > agoraMs) continue;
    const atras = hoje - diaNum(ts);
    if (atras >= 0 && atras < dias) out[dias - 1 - atras] = (out[dias - 1 - atras] ?? 0) + 1;
  }
  return out;
}

/**
 * Quando foi a última mensagem, do jeito que se lê numa lista: a hora se foi hoje,
 * "ontem", o dia da semana até 6 dias, depois dia e mês (e o ano, se for outro).
 */
export function rotuloUltimaMsg(iso: string | null, agoraMs: number): string {
  const ts = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(ts)) return '—';
  const atras = diaNum(agoraMs) - diaNum(ts);
  if (atras <= 0) return hhmm(minutosBrt(ts));
  if (atras === 1) return 'ontem';
  // Os campos UTC deste Date são a data de Brasília.
  const d = new Date(ts - OFFSET_MS);
  if (atras < 7) return SEMANA[d.getUTCDay()] ?? '—';
  const base = `${d.getUTCDate()} ${MESES[d.getUTCMonth()]}`;
  const anoAgora = new Date(agoraMs - OFFSET_MS).getUTCFullYear();
  return d.getUTCFullYear() === anoAgora ? base : `${base} ${d.getUTCFullYear()}`;
}

/**
 * Cliente de trabalho: recebeu orçamento, ou é grupo, ou é conversa direta
 * com etiqueta de empresa. Marcado só como "Pessoal" fica de fora.
 */
export function ehTrabalho(l: Pick<LinhaCliente, 'tipo' | 'etiquetas' | 'orcamentos'>): boolean {
  if ((l.orcamentos ?? 0) > 0) return true;
  const empresas = l.etiquetas.filter((e) => e !== 'Pessoal');
  if (l.etiquetas.includes('Pessoal') && empresas.length === 0) return false;
  return l.tipo === 'grupo' || empresas.length > 0;
}

/** Recorte rápido da barra de filtros, um de cada vez, como no filtro de antes. */
export type Segmento = 'todos' | 'esperando' | 'grupos' | 'dms';

export interface FiltrosClientes {
  /** "trabalho" esconde o pessoal e as conversas soltas. */
  contexto: 'trabalho' | 'tudo';
  busca: string;
  segmento: Segmento;
  etiqueta: string | null;
}

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

/** Esperando é quem aguarda resposta e não foi silenciado: a mesma conta do rodapé. */
function esperando(l: LinhaCliente): boolean {
  return l.aguardando && !l.silenciado;
}

function noSegmento(l: LinhaCliente, s: Segmento): boolean {
  if (s === 'esperando') return esperando(l);
  if (s === 'grupos') return l.tipo === 'grupo';
  if (s === 'dms') return l.tipo === 'dm';
  return true;
}

/** Tudo menos o segmento: a base das contagens do seletor. */
function passaNoResto(l: LinhaCliente, f: FiltrosClientes, q: string): boolean {
  if (f.contexto === 'trabalho' && !ehTrabalho(l)) return false;
  if (f.etiqueta && !l.etiquetas.includes(f.etiqueta)) return false;
  return !q || semAcento(l.nome).includes(q);
}

export function filtrarLinhas<T extends LinhaCliente>(linhas: T[], f: FiltrosClientes): T[] {
  const q = semAcento(f.busca);
  return linhas.filter((l) => noSegmento(l, f.segmento) && passaNoResto(l, f, q));
}

/** Quantos cairiam em cada segmento com o resto dos filtros como está. */
export function contagemDosSegmentos(linhas: LinhaCliente[], f: FiltrosClientes): Record<Segmento, number> {
  const q = semAcento(f.busca);
  const out: Record<Segmento, number> = { todos: 0, esperando: 0, grupos: 0, dms: 0 };
  for (const l of linhas) {
    if (!passaNoResto(l, f, q)) continue;
    out.todos++;
    if (esperando(l)) out.esperando++;
    if (l.tipo === 'grupo') out.grupos++;
    else out.dms++;
  }
  return out;
}

/** "espera" é a ordem do servidor: quem espera há mais tempo primeiro, silenciados no fim. */
export type ChaveOrdem = 'espera' | 'atividade' | 'ultima' | 'nome' | 'orcamento';

export interface Ordem {
  chave: ChaveOrdem;
  desc: boolean;
}

const NOMES = new Intl.Collator('pt-BR', { sensitivity: 'base' });

function valorDaOrdem(l: LinhaCliente, chave: ChaveOrdem): number | null {
  switch (chave) {
    case 'atividade':
      return l.msgsCliente30d;
    case 'ultima': {
      const ts = l.ultimaTimestamp ? Date.parse(l.ultimaTimestamp) : Number.NaN;
      return Number.isNaN(ts) ? null : ts;
    }
    case 'orcamento':
      return l.orcamentos ?? 0;
    default:
      return null;
  }
}

/** Ordena sem mexer na lista original; quem não tem o valor fica no fim nos dois sentidos. */
export function ordenarLinhas<T extends LinhaCliente>(linhas: T[], o: Ordem): T[] {
  if (o.chave === 'espera') return [...linhas];
  if (o.chave === 'nome') return [...linhas].sort((a, b) => (o.desc ? -1 : 1) * NOMES.compare(a.nome, b.nome));
  return [...linhas].sort((a, b) => {
    const va = valorDaOrdem(a, o.chave);
    const vb = valorDaOrdem(b, o.chave);
    if (va === null || vb === null) return va === vb ? 0 : va === null ? 1 : -1;
    return (o.desc ? vb - va : va - vb) || b.msgsCliente30d - a.msgsCliente30d;
  });
}

/** Dos que esperam, quantos estão sem mensagem nova há mais de 7 dias. */
export function contarParados(linhas: LinhaCliente[], agoraMs: number): number {
  return linhas.filter((l) => esperando(l) && esperaParada(l, agoraMs)).length;
}

export interface TotaisTabela {
  clientes: number;
  /** Esperando resposta, sem contar os silenciados. */
  esperando: number;
}

export function totaisDaTabela(linhas: LinhaCliente[]): TotaisTabela {
  let aguardam = 0;
  for (const l of linhas) {
    if (esperando(l)) aguardam++;
  }
  return { clientes: linhas.length, esperando: aguardam };
}
