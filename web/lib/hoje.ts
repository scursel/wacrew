import { diaBrt, hhmm, minutosBrt } from './agenda-semana';
import type { Evento } from './google/evento';
import { MESES } from './painel';

/**
 * Contas da tela Hoje: a frase do dia, a faixa de situação, quem espera há
 * mais de 24 h, a fila da IA e a agenda do dia. Puro: dados e relógio vêm do
 * chamador. Datas e horas em Brasília.
 */

const MIN_MS = 60_000;
const H_MS = 60 * MIN_MS;
const DIA_MS = 24 * H_MS;
const QUATRO_HORAS = 4 * H_MS;

const DIAS_DA_SEMANA = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];

/** "Quarta, 7 de outubro". */
export function dataPorExtenso(agoraMs: number): string {
  const dia = diaBrt(agoraMs);
  const semana = DIAS_DA_SEMANA[new Date(`${dia}T00:00:00Z`).getUTCDay()];
  return `${semana}, ${Number(dia.slice(8, 10))} de ${MESES[Number(dia.slice(5, 7)) - 1]}`;
}

function contagem(n: number, um: string, varios: string): string {
  return `${n} ${n === 1 ? um : varios}`;
}

/** Junta partes com vírgula e "e" antes da última. */
function juntar(partes: string[]): string {
  if (partes.length <= 1) return partes[0] ?? '';
  return `${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}`;
}

/**
 * A frase do cabeçalho. A fila da IA e a agenda vêm da nuvem e podem não
 * responder: a parte desconhecida (null) fica de fora em vez de virar zero.
 */
export function fraseDoDia(p: { esperando: number; comIa: number | null; compromissos: number | null }): string {
  const partes = [
    p.esperando === 0 ? 'Ninguém esperando resposta' : `${contagem(p.esperando, 'cliente', 'clientes')} esperando resposta`,
  ];
  if (p.comIa !== null) {
    partes.push(p.comIa === 0 ? 'a IA sem envios na fila' : `a IA cuidando de ${contagem(p.comIa, 'conversa', 'conversas')}`);
  }
  if (p.compromissos !== null) {
    partes.push(
      p.compromissos === 0
        ? 'nenhum compromisso até o fim do dia'
        : `${contagem(p.compromissos, 'compromisso', 'compromissos')} até o fim do dia`,
    );
  }
  return `${juntar(partes)}.`;
}

/** Espera sem resposta há mais que isso não conta como "esperando": é a mesma régua da Caixa. */
export const ESPERA_PARADA_MS = 7 * 24 * H_MS;

/** Esperando (só o que ainda dá para salvar), quantos passaram de 4 h e quantos estão parados. */
export interface ResumoEsperandoPorLinha {
  linha: string;
  rotulo: string;
  total: number;
  acimaDe4h: number;
}

/** O mesmo resumo de espera, separado por linha (multi-linha, fatia 9). Sem linha = padrão. */
export function resumoEsperandoPorLinha(
  itens: Array<{ waitingMs: number; ultimaMsgMs?: number; linha?: string }>,
  linhas: Array<{ id: string; rotulo: string }>,
  padraoId = 'principal',
): ResumoEsperandoPorLinha[] {
  return linhas.map((l) => {
    const r = resumoEsperando(itens.filter((i) => (i.linha ?? padraoId) === l.id));
    return { linha: l.id, rotulo: l.rotulo, total: r.total, acimaDe4h: r.acimaDe4h };
  });
}

export function resumoEsperando(
  itens: Array<{ waitingMs: number; ultimaMsgMs?: number }>,
): { total: number; acimaDe4h: number; paradas: number } {
  const vivas = itens.filter((i) => (i.ultimaMsgMs ?? i.waitingMs) <= ESPERA_PARADA_MS);
  return {
    total: vivas.length,
    acimaDe4h: vivas.filter((i) => i.waitingMs > QUATRO_HORAS).length,
    paradas: itens.length - vivas.length,
  };
}

export type EstadoWhatsApp = 'conectado' | 'pareando' | 'desconectado';

/** Mesma leitura do ponto de conexão do trilho. */
export function estadoDoWhatsApp(s: { connection?: string; qr?: string | null } | null): EstadoWhatsApp {
  if (s?.connection === 'open') return 'conectado';
  if (s?.qr || s?.connection === 'connecting' || s?.connection === 'qr') return 'pareando';
  return 'desconectado';
}

// ── Sinais ─────────────────────────────────────────────────────────────────

export type TomSinal = 'perigo' | 'atencao' | 'neutro';

export interface SinalDoDia {
  chave: string;
  slug: string;
  nome: string;
  /** Curto, para o chip. */
  texto: string;
  /** O que o sinal pede, por extenso. */
  explicacao: string;
  tom: TomSinal;
}

const ORDEM_TOM: Record<TomSinal, number> = { perigo: 0, atencao: 1, neutro: 2 };

export interface OpcoesSinaisDoDia {
  sinaisIgnorados?: Record<string, string>;
  muted?: Record<string, boolean>;
  /** Notas baixas do CSAT (F7) dos últimos 7 dias, para o selo "nota baixa sem retorno". */
  csatBaixas?: Array<{ slug: string; nome?: string; nota: number; timestamp: string }>;
  /** Orçamentos aguardando retorno além do follow-up de 48h úteis (Feature 4). */
  orcamentosSemRetorno?: Array<{ slug: string; nome: string; desdeIso: string }>;
}

const JANELA_CSAT_BAIXA_MS = 7 * 24 * 60 * 60_000;

function extrairOpcoesSinais(
  opcoes?: OpcoesSinaisDoDia | Record<string, string>,
): OpcoesSinaisDoDia {
  if (!opcoes) return {};
if (
    ('sinaisIgnorados' in opcoes && typeof opcoes.sinaisIgnorados === 'object') ||
    ('muted' in opcoes && typeof opcoes.muted === 'object') ||
    ('csatBaixas' in opcoes && Array.isArray(opcoes.csatBaixas)) ||
    'orcamentosSemRetorno' in opcoes
  ) {
    return opcoes as OpcoesSinaisDoDia;
  }
  return { sinaisIgnorados: opcoes as Record<string, string> };
}

function explicacaoEspera(e: { groupName: string; who?: string; preview?: string }): string {
  const previa = e.preview?.trim();
  if (!previa) {
    return 'cliente esperando resposta há mais de 24 h: responder ou marcar como resolvido na caixa';
  }
  const quem = e.who?.trim();
  const texto = quem && quem !== e.groupName ? `${quem}: ${previa}` : previa;
  return texto.length > 140 ? `${texto.slice(0, 137)}…` : texto;
}

/**
 * Sinais do dia: quem está sem resposta há mais de 24 h (da caixa de entrada),
 * num texto curto. O mais grave primeiro.
 */
export function sinaisDoDia(
  esperando: Array<{ slug: string; groupName: string; waitingMs: number; ultimaMsgMs?: number; who?: string; preview?: string }>,
  agoraMs: number,
  opcoes?: OpcoesSinaisDoDia | Record<string, string>,
): SinalDoDia[] {
  const { sinaisIgnorados, muted, csatBaixas, orcamentosSemRetorno } = extrairOpcoesSinais(opcoes);
  const out: SinalDoDia[] = [];
  for (const o of orcamentosSemRetorno ?? []) {
    const chave = `${o.slug}|orcamento`;
    if (Boolean(sinaisIgnorados?.[chave])) continue;
    out.push({
      chave,
      slug: o.slug,
      nome: o.nome,
      texto: "orçamento sem retorno",
      explicacao: `orçamento enviado em ${o.desdeIso.slice(0, 10)} sem retorno do cliente — follow-ups de 24h/48h úteis já saíram`,
      tom: "atencao",
    });
  }
  for (const e of esperando) {
    if (e.waitingMs <= DIA_MS || (e.ultimaMsgMs ?? e.waitingMs) > ESPERA_PARADA_MS) continue;
    if (muted?.[e.slug] === true) continue;
    const chave = `${e.slug}|espera`;
    if (Boolean(sinaisIgnorados?.[chave])) continue;
    const horas = Math.floor(e.waitingMs / H_MS);
    const texto = horas < 48 ? `sem resposta há ${horas} h` : `sem resposta há ${Math.floor(e.waitingMs / DIA_MS)} dias`;
    const explicacao = explicacaoEspera(e);
    out.push({ chave, slug: e.slug, nome: e.groupName, texto, explicacao, tom: 'perigo' });
  }
  for (const baixa of csatBaixas ?? []) {
    const t = Date.parse(baixa.timestamp);
    if (!Number.isFinite(t) || agoraMs - t > JANELA_CSAT_BAIXA_MS) continue;
    const chave = `${baixa.slug}|csat-baixa`;
    if (Boolean(sinaisIgnorados?.[chave])) continue;
    out.push({
      chave,
      slug: baixa.slug,
      nome: baixa.nome ?? baixa.slug,
      texto: `nota baixa na avaliação (${baixa.nota}/5)`,
      explicacao: 'Cliente deu nota baixa na pesquisa de satisfação: retornar para entender e resolver',
      tom: 'perigo',
    });
  }
  return out.map((s, i) => ({ s, i })).sort((a, b) => ORDEM_TOM[a.s.tom] - ORDEM_TOM[b.s.tom] || a.i - b.i).map(({ s }) => s);
}

// ── Fila da IA ─────────────────────────────────────────────────────────────

/** O pedaço do resumo de ticket da fila de envio (`GET /entregas`) que a tela usa. */
export interface TicketResumo {
  ticket: string;
  slug: string;
  estado: string;
  enviados: number;
  total: number;
  entregarEm: string;
  iniciadoEm?: string | null;
}

export interface ResumoFila {
  total: number;
  entregando: number;
  agendados: number;
  /** Quando começa a próxima entrega agendada. */
  proximaMs: number | null;
}

const vivo = (t: TicketResumo) => t.estado === 'agendado' || t.estado === 'entregando';

export function resumoDaFila(tickets: TicketResumo[]): ResumoFila {
  const vivos = tickets.filter(vivo);
  const agendados = vivos.filter((t) => t.estado === 'agendado');
  const proximas = agendados.map((t) => Date.parse(t.entregarEm)).filter((n) => !Number.isNaN(n));
  return {
    total: vivos.length,
    entregando: vivos.length - agendados.length,
    agendados: agendados.length,
    proximaMs: proximas.length ? Math.min(...proximas) : null,
  };
}

/** Entregando primeiro (quem começou antes no topo), depois agendado pelo horário. */
export function ordenarTickets<T extends TicketResumo>(tickets: T[]): T[] {
  const chave = (t: T) => Date.parse((t.estado === 'entregando' ? t.iniciadoEm : null) ?? t.entregarEm) || 0;
  return tickets
    .filter(vivo)
    .sort((a, b) => (a.estado === b.estado ? 0 : a.estado === 'entregando' ? -1 : 1) || chave(a) - chave(b));
}

/** Texto curto da célula "Com a IA"; null é a fila fora do alcance. */
export function textoDaFila(r: ResumoFila | null): string {
  if (!r) return 'fila indisponível';
  if (r.entregando > 0) return `${r.entregando} entregando agora`;
  if (r.proximaMs !== null) return `próxima às ${hhmm(minutosBrt(r.proximaMs))}`;
  return 'nada na fila';
}

/** Tickets distintos que a fila registrou como interrompidos hoje (`.entregas.jsonl`). */
export function interrompidasHoje(linhas: Array<{ ts: string; ticket: string; estado: string }>, agoraMs: number): number {
  const hoje = diaBrt(agoraMs);
  const tickets = new Set<string>();
  for (const l of linhas) {
    const t = Date.parse(l.ts);
    if (l.estado === 'interrompido' && !Number.isNaN(t) && t <= agoraMs && diaBrt(t) === hoje) tickets.add(l.ticket);
  }
  return tickets.size;
}

// ── Agenda do dia ──────────────────────────────────────────────────────────

export type EstadoItemAgenda = 'passado' | 'agora' | 'proximo' | 'normal';

export interface ItemAgenda {
  chave: string;
  titulo: string;
  cor: string;
  /** "09:00" ou "dia todo". */
  quando: string;
  detalhe: string;
  estado: EstadoItemAgenda;
}

export interface AgendaDoDia {
  /** Faixa do dia em horas: 8 às 20, esticada para caber eventos fora dela. */
  inicioH: number;
  fimH: number;
  marcas: number[];
  /** Posição em % da faixa. */
  blocos: Array<{ chave: string; cor: string; esquerda: number; largura: number; passado: boolean }>;
  /** Linha do agora em % da faixa; null fora dela. */
  agora: number | null;
  itens: ItemAgenda[];
  /** Itens que não couberam na lista. */
  restantes: number;
}

const LARGURA_MINIMA = 1.6;

function quantoFalta(min: number): string {
  if (min < 60) return `daqui a ${Math.max(1, min)} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `daqui a ${h} h ${m} min` : `daqui a ${h} h`;
}

function detalheDoEvento(ev: Evento): string {
  if (ev.local?.trim()) return ev.local.trim();
  if (ev.meet) return 'Google Meet';
  const n = ev.convidados.length;
  return n === 0 ? 'só você' : `com ${contagem(n, 'convidado', 'convidados')}`;
}

interface Intervalo {
  ev: Evento;
  s: number;
  e: number;
}

/** Eventos com horário que tocam o dia de hoje, cortados à meia-noite. */
function comHorarioDeHoje(eventos: Evento[], agoraMs: number): Intervalo[] {
  const ini = Date.parse(`${diaBrt(agoraMs)}T00:00:00-03:00`);
  const fim = ini + DIA_MS;
  return eventos
    .filter((ev) => !ev.diaInteiro)
    .map((ev) => ({ ev, s: Date.parse(ev.inicio), e: Date.parse(ev.fim) }))
    .filter((x) => x.s < fim && x.e > ini)
    .map((x) => ({ ev: x.ev, s: Math.max(x.s, ini), e: Math.min(x.e, fim) }))
    .sort((a, b) => a.s - b.s || a.e - b.e);
}

export function agendaDoDia(eventos: Evento[], agoraMs: number, maxItens = 4): AgendaDoDia {
  const hoje = diaBrt(agoraMs);
  const inicioDoDia = Date.parse(`${hoje}T00:00:00-03:00`);
  const doDia = comHorarioDeHoje(eventos, agoraMs);
  const minutos = (t: number) => (t - inicioDoDia) / MIN_MS;

  let inicioH = Math.max(0, Math.min(8, ...doDia.map((x) => Math.floor(minutos(x.s) / 60))));
  let fimH = Math.min(24, Math.max(20, ...doDia.map((x) => Math.ceil(minutos(x.e) / 60))));
  // As cinco marcas ficam distribuídas por igual: a faixa fecha em múltiplo de 4 h.
  while ((fimH - inicioH) % 4 !== 0) {
    if (fimH < 24) fimH++;
    else inicioH--;
  }
  const faixaMin = (fimH - inicioH) * 60;
  const pct = (min: number) => ((min - inicioH * 60) / faixaMin) * 100;
  const agoraMin = minutos(agoraMs);

  const blocos = doDia.map((x) => ({
    chave: `${x.ev.agenda}|${x.ev.id}`,
    cor: x.ev.cor,
    esquerda: pct(minutos(x.s)),
    largura: Math.max(LARGURA_MINIMA, pct(minutos(x.e)) - pct(minutos(x.s))),
    passado: x.e <= agoraMs,
  }));

  const proximo = doDia.find((x) => x.s > agoraMs);
  const comHorario: ItemAgenda[] = doDia.map((x) => {
    const estado: EstadoItemAgenda =
      x.e <= agoraMs ? 'passado' : x.s <= agoraMs ? 'agora' : x === proximo ? 'proximo' : 'normal';
    const detalhe =
      estado === 'agora'
        ? `agora, até ${hhmm(minutosBrt(x.e))}`
        : estado === 'proximo'
          ? quantoFalta(Math.round((x.s - agoraMs) / MIN_MS))
          : detalheDoEvento(x.ev);
    return { chave: `${x.ev.agenda}|${x.ev.id}`, titulo: x.ev.titulo, cor: x.ev.cor, quando: hhmm(minutosBrt(x.s)), detalhe, estado };
  });
  const diaTodo: ItemAgenda[] = eventos
    .filter((ev) => ev.diaInteiro && ev.inicio <= hoje && hoje < ev.fim)
    .map((ev) => ({ chave: `${ev.agenda}|${ev.id}`, titulo: ev.titulo, cor: ev.cor, quando: 'dia todo', detalhe: detalheDoEvento(ev), estado: 'normal' }));

  let itens = [...diaTodo, ...comHorario];
  const sobra = itens.length - maxItens;
  if (sobra > 0) {
    // Sem espaço, saem primeiro os que já passaram (do mais antigo), depois o fim da lista.
    const passados = itens.filter((i) => i.estado === 'passado').slice(0, sobra);
    itens = itens.filter((i) => !passados.includes(i)).slice(0, maxItens);
  }

  return {
    inicioH,
    fimH,
    marcas: Array.from({ length: 5 }, (_, k) => inicioH + (k * (fimH - inicioH)) / 4),
    blocos,
    agora: agoraMin >= inicioH * 60 && agoraMin <= fimH * 60 ? pct(agoraMin) : null,
    itens,
    restantes: diaTodo.length + comHorario.length - itens.length,
  };
}

/** Compromissos com horário que ainda não terminaram hoje (a frase do cabeçalho). */
export function compromissosRestantes(eventos: Evento[], agoraMs: number): number {
  return comHorarioDeHoje(eventos, agoraMs).filter((x) => x.e > agoraMs).length;
}
