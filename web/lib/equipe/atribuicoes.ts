import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATA_DIR, registroDeLinhas } from '../paths';
import { normalizarChave, separarChave } from '../linhas';
import { writeJsonAtomic } from '../json-store';
import { escolherProximoRoundRobin } from './disponibilidade';

/**
 * Multi-linha (fatia 2): a chave do mapa é a chave completa da conversa —
 * slug legado na linha padrão, `<linha>--<slug>` nas demais. A função pura
 * `aplicar` não muda (quem chama normaliza na fronteira, em `registrar*`).
 */
function chaveDe(slugOuChave: string): string {
  return normalizarChave(slugOuChave, registroDeLinhas());
}

export const DONO = '@dono';
export interface Atribuicao {
  departamento: string | null;
  origemDepartamento: 'ia' | 'manual' | null;
  responsavel: string | null;
  desde: string | null;
  iaTentouEm?: string;
  /** ISO da última mensagem que a IA leu na última tentativa. */
  iaViuAte?: string;
  /** ISO do último "resolver": atendimento encerrado, a sugestão da IA vale só até aqui. */
  resolvidoEm?: string;
  /** Uma confirmação atrasada não pode desfazer uma decisão mais recente da equipe. */
  geridaEm?: string;
}
export type Atribuicoes = Record<string, Atribuicao>;
export type EventoAtribuicao =
  | { tipo: 'assumir'; por: string; inicioEnvio?: number; soSeNova?: boolean }
  | { tipo: 'responder'; por: string; inicioEnvio?: number }
  | { tipo: 'delegar'; por: string; para: string | null; departamento?: string | null; nota?: string; resumo?: string; motivo?: string }
  | { tipo: 'soltar'; por: string }
  | { tipo: 'departamento'; por: string; departamento: string | null }
  | { tipo: 'sugestao'; departamento: string | null; viuAte?: string }
  | { tipo: 'resolver'; por: string }
  | { tipo: 'reabrir'; por: string };

export interface RegistroEventoAtribuicao {
  ts: string;
  /** Chave completa da conversa (campo histórico: quem lê por `slug` continua funcionando). */
  slug: string;
  /** Idem `slug`, com nome explícito (multi-linha). Ausente em eventos antigos. */
  chave?: string;
  /** Linha da conversa. Ausente em eventos antigos (= padrão). */
  linha?: string;
  /** Slug puro dentro da linha. Ausente em eventos antigos (= `slug`/`chave`). */
  slugPuro?: string;
  tipo: EventoAtribuicao['tipo'];
  por?: string;
  para?: string | null;
  departamento?: string | null;
  nota?: string;
  /** Resumo da passagem (F8): o que quem recebe precisa saber sem reler a conversa. */
  resumo?: string;
  /** Motivo curto da delegação (F8): "precisa de pneu — só Oficina". */
  motivo?: string;
}

export function aplicar(estado: Atribuicoes, slug: string, ev: EventoAtribuicao, agoraIso: string): Atribuicoes {
  const atual: Atribuicao = estado[slug] ? { ...estado[slug] } : { departamento: null, origemDepartamento: null, responsavel: null, desde: null };
  switch (ev.tipo) {
    case 'assumir': case 'responder':
      if (atual.responsavel) return estado;
      if (ev.tipo === 'assumir' && ev.soSeNova && estado[slug]) {
        const apenasTentativaIA = atual.iaTentouEm && !atual.departamento && !atual.origemDepartamento
          && !atual.geridaEm && !atual.resolvidoEm;
        if (!apenasTentativaIA) return estado;
      }
      if (ev.inicioEnvio !== undefined && Date.parse(atual.geridaEm ?? atual.resolvidoEm ?? '') >= ev.inicioEnvio) return estado;
      atual.responsavel = ev.por; atual.desde = agoraIso; break;
    case 'delegar':
      atual.responsavel = ev.para; atual.desde = ev.para ? agoraIso : null;
      if (ev.departamento !== undefined) { atual.departamento = ev.departamento; atual.origemDepartamento = 'manual'; }
      break;
    case 'soltar': atual.responsavel = null; atual.desde = null; break;
    case 'resolver': atual.responsavel = null; atual.desde = null; atual.resolvidoEm = agoraIso; break;
    // Reabrir é o inverso do resolver: sem ressuscitar responsável, mas o atendimento
    // volta a ser o mesmo — sem o carimbo antigo, a IA não reclassifica por "resolver
    // depois do que leu" quem acabou de ser reaberto à mão.
    case 'reabrir': delete atual.resolvidoEm; break;
    // Tirar o departamento na mão também é escolha manual: a IA não volta a preencher.
    case 'departamento': atual.departamento = ev.departamento; atual.origemDepartamento = 'manual'; break;
    case 'sugestao':
      atual.iaTentouEm = agoraIso;
      atual.iaViuAte = ev.viuAte ?? agoraIso;
      // A IA troca a própria sugestão (atendimento novo, assunto novo), nunca a escolha manual.
      if (atual.origemDepartamento !== 'manual' && (ev.departamento || atual.origemDepartamento === 'ia')) {
        atual.departamento = ev.departamento; atual.origemDepartamento = ev.departamento ? 'ia' : null;
      }
      break;
  }
  if (ev.tipo !== 'sugestao' && ev.tipo !== 'assumir' && ev.tipo !== 'responder') atual.geridaEm = agoraIso;
  return { ...estado, [slug]: atual };
}

const arquivo = () => join(DATA_DIR, '.equipe', 'atribuicoes.json');
async function lerStrict(): Promise<Atribuicoes> {
  try {
    const valor: unknown = JSON.parse(await readFile(arquivo(), 'utf8'));
    if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Error('inválido');
    return valor as Atribuicoes;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return {};
    throw new Error('arquivo de atribuições ilegível — corrija antes de alterar');
  }
}
export async function lerAtribuicoes(): Promise<Atribuicoes> { try { return await lerStrict(); } catch { return {}; } }
let fila: Promise<unknown> = Promise.resolve();
function serializar<T>(fn: () => Promise<T>): Promise<T> { const passo = fila.then(fn); fila = passo.catch(() => {}); return passo; }
async function gravarEstado(estado: Atribuicoes, slug: string, ev: EventoAtribuicao, ts: string): Promise<void> {
  await writeJsonAtomic(arquivo(), estado);
  const { linha, slug: slugPuro } = separarChave(slug, registroDeLinhas());
  await appendFile(join(DATA_DIR, '.equipe', 'atribuicoes.jsonl'), `${JSON.stringify({ ts, slug, chave: slug, linha, slugPuro, ...ev })}\n`);
}

export interface ResultadoRegistro {
  atribuicao: Atribuicao;
  /** false quando o evento não mudou nada (assumir/responder com responsável vigente). */
  aplicou: boolean;
  /** true quando não aplicou porque outra pessoa já é a responsável. */
  conflito: boolean;
}

/**
 * Registra dentro da fila serializada e diz se aplicou. "Assumir"/"responder" com
 * responsável vigente é no-op de verdade: não reescreve o estado nem suja o histórico —
 * quem chamou usa `aplicou`/`conflito` para não disparar efeitos (autônomo, webhook)
 * cima de uma atribuição que não aconteceu.
 */
export function registrarComResultado(slug: string, ev: EventoAtribuicao): Promise<ResultadoRegistro> {
  const chave = chaveDe(slug);
  return serializar(async () => {
    const ts = new Date().toISOString();
    const estado = await lerStrict();
    const proximo = aplicar(estado, chave, ev, ts);
    if (proximo === estado) {
      const atual: Atribuicao = estado[chave] ?? { departamento: null, origemDepartamento: null, responsavel: null, desde: null };
      const conflito =
        (ev.tipo === 'assumir' || ev.tipo === 'responder') && atual.responsavel !== null && atual.responsavel !== ev.por;
      return { atribuicao: atual, aplicou: false, conflito };
    }
    await gravarEstado(proximo, chave, ev, ts);
    return { atribuicao: proximo[chave]!, aplicou: true, conflito: false };
  });
}

export async function registrar(slug: string, ev: EventoAtribuicao): Promise<Atribuicao> {
  return (await registrarComResultado(slug, ev)).atribuicao;
}

export interface ResultadoRoundRobin {
  atribuicao: Atribuicao;
  aplicou: boolean;
  escolhido: string | null;
}

/**
 * Round-robin na mesma operação serializada dos outros registros: checar "sem
 * responsável" e delegar ao próximo acontecem sem intervalo para outra atribuição
 * entrar no meio e ser roubada pela delegação. Sem responsável livre ou sem ninguém
 * elegível, não avança o cursor e devolve `aplicou: false`.
 */
export function atribuirRoundRobinSeLivre(
  slug: string,
  por: string,
  departamentoId: string,
  membros: string[],
  /** Resumo da passagem gravado no evento (F8); ausente = comportamento anterior. */
  resumo?: string,
): Promise<ResultadoRoundRobin> {
  const chave = chaveDe(slug);
  return serializar(async () => {
    const estado = await lerStrict();
    const atual = estado[chave];
    if (atual?.responsavel) return { atribuicao: atual, aplicou: false, escolhido: null };
    const escolhido = await escolherProximoRoundRobin(departamentoId, membros);
    const base: Atribuicao = atual ?? { departamento: null, origemDepartamento: null, responsavel: null, desde: null };
    if (!escolhido) return { atribuicao: base, aplicou: false, escolhido: null };
    const ts = new Date().toISOString();
    const ev: EventoAtribuicao = { tipo: 'delegar', por, para: escolhido, ...(resumo ? { resumo } : {}) };
    const proximo = aplicar(estado, chave, ev, ts);
    await gravarEstado(proximo, chave, ev, ts);
    return { atribuicao: proximo[chave]!, aplicou: true, escolhido };
  });
}
export function liberarLogin(login: string): Promise<void> {
  return serializar(async () => { const estado = await lerStrict(); for (const a of Object.values(estado)) if (a.responsavel === login) { a.responsavel = null; a.desde = null; a.geridaEm = new Date().toISOString(); } await writeJsonAtomic(arquivo(), estado); });
}
export function limparDepartamento(id: string): Promise<void> {
  return serializar(async () => { const estado = await lerStrict(); for (const a of Object.values(estado)) if (a.departamento === id) { a.departamento = null; a.origemDepartamento = null; delete a.iaTentouEm; delete a.iaViuAte; } await writeJsonAtomic(arquivo(), estado); });
}

export async function lerHistoricoAtribuicoes(slug?: string): Promise<RegistroEventoAtribuicao[]> {
  const chave = slug ? chaveDe(slug) : undefined;
  try {
    const raw = await readFile(join(DATA_DIR, '.equipe', 'atribuicoes.jsonl'), 'utf8');
    const out: RegistroEventoAtribuicao[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line) as RegistroEventoAtribuicao;
        if ((!chave || ev.slug === chave || ev.chave === chave) && typeof ev.ts === 'string' && typeof ev.tipo === 'string') out.push(ev);
      } catch {
        /* linha corrompida */
      }
    }
    return out;
  } catch {
    return [];
  }
}
