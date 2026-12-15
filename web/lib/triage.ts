import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { normalizarChave } from './linhas';
import { DATA_DIR, registroDeLinhas } from './paths';

/** Ciclo de vida explícito da conversa na inbox. */
export type StatusConversa = 'aberta' | 'pendente' | 'adiada' | 'resolvida';

/** Estado de triagem do painel (chave = slug na padrão, `<linha>--<slug>` nas demais). Arquivo do painel; o coletor não toca. */
const TRIAGE_FILE = join(DATA_DIR, '.triage.json');

export interface TriageState {
  resolved: Record<string, string>; // slug -> ISO timestamp "resolvido até aqui"
  status: Record<string, StatusConversa>; // slug -> status explícito na inbox
  snoozedUntil: Record<string, string>; // slug -> ISO timestamp até quando adiada
  markedUnread: Record<string, boolean>; // slug -> marcada manualmente como não lida
  muted: Record<string, boolean>; // slug -> silenciado (coleta mas não alerta)
  notes: Record<string, string>; // slug -> notas livres (mini-CRM)
  lastSeen: Record<string, string>; // slug -> ISO timestamp da última visita
  copilot: Record<string, boolean>; // slug -> copiloto de IA ligado (opt-in por grupo)
  alertar: Record<string, boolean>; // slug -> notificar no Mac quando chega msg (opt-in por chat)
  autonomo: Record<string, boolean>; // slug -> agente envia sem confirmar (default ausente = confirmar)
  typos: Record<string, true>; // slug -> typo proposital ligado no envio (opt-in por chat; default ausente = OFF)
  memorySources: Record<string, string[]>; // slug -> lista de dirs absolutos de memória vinculados
  etiquetas: Record<string, string[]>; // slug -> etiquetas do chat (empresa/contrato/pessoal)
  etiquetasPadrao: string[]; // etiquetas sugeridas a todos os chats (pack de autocenter)
  latenciaMaxima: Record<string, number>; // slug -> teto (s) da latência humana da entrega (ausente = padrão)
  sinaisIgnorados: Record<string, string>; // chave "${slug}|${tipo}" -> ISO timestamp de quando foi ignorado
}

function emptyState(): TriageState {
  return { resolved: {}, status: {}, snoozedUntil: {}, markedUnread: {}, muted: {}, notes: {}, lastSeen: {}, copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {}, etiquetasPadrao: [], latenciaMaxima: {}, sinaisIgnorados: {} };
}

/** Normaliza um objeto cru em Record<string, T>, descartando entradas do tipo errado. */
function pick<T>(raw: unknown, ok: (v: unknown) => v is T): Record<string, T> {
  const out: Record<string, T> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (ok(v)) out[k] = v;
    }
  }
  return out;
}

const isString = (v: unknown): v is string => typeof v === 'string';
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isTrue = (v: unknown): v is true => v === true;
const isPositivo = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;
const isStatusConversa = (v: unknown): v is StatusConversa =>
  v === 'aberta' || v === 'pendente' || v === 'adiada' || v === 'resolvida';
const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

/** Normaliza Record<string, string[]> descartando entradas inválidas. */
function pickArrays(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (raw && typeof raw === 'object') {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (isStringArray(v)) out[k] = v;
    }
  }
  return out;
}

function normalizeTriage(raw: unknown): TriageState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('estado de triagem inválido');
  }
  const parsed = raw as Record<string, unknown>;
  return {
    resolved: pick(parsed.resolved, isString),
    status: pick(parsed.status, isStatusConversa),
    snoozedUntil: pick(parsed.snoozedUntil, isString),
    markedUnread: pick(parsed.markedUnread, isBool),
    muted: pick(parsed.muted, isBool),
    notes: pick(parsed.notes, isString),
    lastSeen: pick(parsed.lastSeen, isString),
    copilot: pick(parsed.copilot, isBool),
    alertar: pick(parsed.alertar, isBool),
    autonomo: pick(parsed.autonomo, isBool),
    typos: pick(parsed.typos, isTrue),
    memorySources: pickArrays(parsed.memorySources),
    etiquetas: pickArrays(parsed.etiquetas),
    etiquetasPadrao: isStringArray(parsed.etiquetasPadrao) ? [...parsed.etiquetasPadrao] : [],
    latenciaMaxima: pick(parsed.latenciaMaxima, isPositivo),
    sinaisIgnorados: pick(parsed.sinaisIgnorados, isString),
  };
}

/**
 * Cache por (mtime, size) da leitura: readTriage é chamado por fila, por
 * conversa e por escrita — sem ele cada um relia e re-normalizava o arquivo.
 * Leituras concorrentes dividem a mesma leitura em voo. Toda escrita pelo
 * painel passa por `alterarTriage`, que invalida o cache.
 */
let cacheTriage: { mtimeMs: number; size: number; valor: TriageState } | null = null;
/** Voo de leitura com a versão (mtime+size) de quando começou: versão nova não herda voo velho. */
let vooTriage: { chave: string; promessa: Promise<TriageState> } | null = null;

/** Lê o estado de triagem (default vazio se não existir ou estiver corrompido). */
export async function readTriage(): Promise<TriageState> {
  let s: Awaited<ReturnType<typeof stat>>;
  try {
    s = await stat(TRIAGE_FILE);
  } catch {
    cacheTriage = null;
    return emptyState();
  }
  if (cacheTriage && cacheTriage.mtimeMs === s.mtimeMs && cacheTriage.size === s.size) {
    return cacheTriage.valor;
  }
  const chave = `${s.mtimeMs}:${s.size}`;
  if (vooTriage && vooTriage.chave === chave) return vooTriage.promessa;
  const promessa = (async () => {
    try {
      const valor = normalizeTriage(JSON.parse(await readFile(TRIAGE_FILE, 'utf8')));
      // Só guarda no cache se este voo ainda é o vigente: um voo antigo terminando
      // depois de uma versão nova não pode sobrescrever o cache mais novo com o velho.
      if (vooTriage?.chave === chave) cacheTriage = { mtimeMs: s.mtimeMs, size: s.size, valor };
      return valor;
    } catch {
      return emptyState();
    }
  })();
  vooTriage = { chave, promessa };
  try {
    return await promessa;
  } finally {
    if (vooTriage?.promessa === promessa) vooTriage = null;
  }
}

async function alterarTriage(fn: (state: TriageState) => void): Promise<void> {
  await alterarJsonAtomico(TRIAGE_FILE, emptyState, fn, { normalizar: normalizeTriage });
  cacheTriage = null;
  vooTriage = null;
}

/**
 * Chave canônica da conversa nos mapas de triagem (multi-linha, fatia 2):
 * linha padrão fica com o slug legado byte a byte; as demais gravam
 * `<linha>--<slug>`. `normalizarChave` separa o prefixo ANTES do slugify —
 * slugificar a chave inteira destruiria `oficina--dm-...`. Nome cru de
 * grupo continua virando o slug da pasta, como os setters faziam.
 */
function chaveDe(slugOuChave: string): string {
  return normalizarChave(slugOuChave, registroDeLinhas());
}

/** Marca resolvido até o timestamp; passe '' para desfazer (remove a entrada). */
export async function setResolved(slug: string, isoTimestamp: string): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (isoTimestamp) {
      state.resolved[chave] = isoTimestamp;
      state.status[chave] = 'resolvida';
      delete state.snoozedUntil[chave];
    } else {
      delete state.resolved[chave];
      if (state.status[chave] === 'resolvida') delete state.status[chave];
    }
  });
}

/**
 * Define o status explícito da conversa (null volta ao padrão 'aberta').
 * Regra única com o corte `resolved` (o botão Resolvida/Reabrir passa por `setResolved`):
 * marcar 'resolvida' grava o corte em agora — e limpa o snooze — para a Caixa não reabrir
 * por causa de uma mensagem anterior ao clique; reabrir ('aberta'/null) ou pôr 'pendente'
 * apaga o corte, senão a Caixa volta a mostrar "resolvida" por cima da escolha.
 */
export async function setStatus(slug: string, status: StatusConversa | null): Promise<void> {
  const chave = chaveDe(slug);
  const agoraIso = status === 'resolvida' ? new Date().toISOString() : null;
  await alterarTriage((state) => {
    if (!status || status === 'aberta') {
      delete state.status[chave];
      delete state.snoozedUntil[chave];
      delete state.resolved[chave];
    } else if (status === 'resolvida') {
      state.status[chave] = 'resolvida';
      state.resolved[chave] = agoraIso as string;
      delete state.snoozedUntil[chave];
    } else {
      state.status[chave] = status;
      if (status !== 'adiada') delete state.snoozedUntil[chave];
      if (status === 'pendente') delete state.resolved[chave];
    }
  });
}

/** Adia a conversa até `untilIso`; passe null/vazio para remover o adiamento. */
export async function setSnooze(slug: string, untilIso: string | null): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (untilIso) {
      state.snoozedUntil[chave] = untilIso;
      state.status[chave] = 'adiada';
    } else {
      delete state.snoozedUntil[chave];
      if (state.status[chave] === 'adiada') delete state.status[chave];
    }
  });
}

/** Marca/desmarca manualmente a conversa como não lida. */
export async function setMarkedUnread(slug: string, unread: boolean): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (unread) state.markedUnread[chave] = true;
    else delete state.markedUnread[chave];
  });
}

/** Silencia/dessilencia um grupo (coleta mas não alerta). */
export async function setMuted(slug: string, muted: boolean): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (muted) state.muted[chave] = true;
    else delete state.muted[chave];
  });
}

/** Liga/desliga o copiloto de IA de um grupo (opt-in por grupo; default = ausente = desligado). */
export async function setCopilot(slug: string, enabled: boolean): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (enabled) state.copilot[chave] = true;
    else delete state.copilot[chave];
  });
}

/** Liga/desliga o alerta (notificação no Mac) de um chat — grupo ou DM (opt-in por conversa).
 * Normaliza a chave com slugify: o notifier faz fs.watch em data/<slug>/, então um nome de
 * grupo cru ("Acme Corp") como chave geraria ENOENT. slugify é idempotente sobre slugs
 * e dm-<id> já válidos, e converte nome→slug (acme-corp), batendo com a pasta real. */
export async function setAlert(slug: string, enabled: boolean): Promise<void> {
  const key = chaveDe(slug);
  await alterarTriage((state) => {
    if (enabled) state.alertar[key] = true;
    else delete state.alertar[key];
  });
}

/** Liga/desliga o MODO AUTÔNOMO de um chat (o agente envia sem confirmar com o humano).
 * Default ausente = `confirmar` (seguro: a IA mostra o texto e espera OK). Convenção respeitada
 * pela IA + estado persistido — NÃO é trava de código (o handler não recusa envio). Mesma
 * normalização de chave do setAlert (slugify idempotente). */
export async function setAutonomo(slug: string, enabled: boolean): Promise<void> {
  const key = chaveDe(slug);
  await alterarTriage((state) => {
    if (enabled) state.autonomo[key] = true;
    else delete state.autonomo[key];
  });
}

/** Liga/desliga o TYPO PROPOSITAL de um chat (o motor de entrega humanizada erra de propósito
 * às vezes). Default ausente = OFF. Mesma normalização de chave do setAlert/setAutonomo (slugify
 * idempotente). */
export async function setTypos(slug: string, enabled: boolean): Promise<void> {
  const key = chaveDe(slug);
  await alterarTriage((state) => {
    if (enabled) state.typos[key] = true;
    else delete state.typos[key];
  });
}

/** Teto (segundos) da latência humana das entregas do chat; null volta ao padrão. */
export async function setLatenciaMaxima(slug: string, segundos: number | null): Promise<void> {
  const key = chaveDe(slug);
  await alterarTriage((state) => {
    if (segundos && segundos > 0) state.latenciaMaxima[key] = Math.round(segundos);
    else delete state.latenciaMaxima[key];
  });
}

/** Define a nota livre de um grupo; nota vazia remove a entrada. */
export async function setNote(slug: string, note: string): Promise<void> {
  const chave = chaveDe(slug);
  const clean = note.trim();
  await alterarTriage((state) => {
    if (clean) state.notes[chave] = clean;
    else delete state.notes[chave];
  });
}

/** Registra a última visita ao grupo; passe '' para limpar. */
export async function setLastSeen(slug: string, isoTimestamp: string): Promise<void> {
  const chave = chaveDe(slug);
  await alterarTriage((state) => {
    if (isoTimestamp) {
      state.lastSeen[chave] = isoTimestamp;
      delete state.markedUnread[chave];
    } else {
      delete state.lastSeen[chave];
    }
  });
}

/**
 * Registra a visita em vários irmãos de DM (`dm-tel` × `dm-lid`) numa ÚNICA escrita
 * atômica, limpando o `markedUnread` de todos sem janela intermediária.
 * `isoTimestamp` vazio limpa o `lastSeen` deles (como `setLastSeen`).
 */
export async function setLastSeenVarios(chaves: readonly string[], isoTimestamp: string): Promise<void> {
  const normalizadas = [...new Set(chaves.map(chaveDe))];
  if (normalizadas.length === 0) return;
  await alterarTriage((state) => {
    for (const chave of normalizadas) {
      if (isoTimestamp) {
        state.lastSeen[chave] = isoTimestamp;
        delete state.markedUnread[chave];
      } else {
        delete state.lastSeen[chave];
      }
    }
  });
}

/** Maior instante (via `Date.parse`) entre os valores válidos; devolve a string original dele. */
export function maxIso(...valores: Array<string | null | undefined>): string | null {
  let melhor: string | null = null;
  let melhorMs = Number.NEGATIVE_INFINITY;
  for (const v of valores) {
    if (!v) continue;
    const ms = Date.parse(v);
    if (Number.isFinite(ms) && ms > melhorMs) {
      melhor = v;
      melhorMs = ms;
    }
  }
  return melhor;
}

/** Visto efetivo da conversa: o maior entre o `lastSeen` de todos os irmãos e o baseline de ativação. */
export function vistoEfetivo(
  lastSeen: Readonly<Record<string, string>>,
  chaves: readonly string[],
  baseline?: string | null,
): string | null {
  return maxIso(baseline, ...chaves.map((k) => lastSeen[k]));
}

/** Mensagem nova = marcada como não lida, ou última mensagem do cliente depois do visto efetivo. */
export function temMensagemNova(p: {
  ultimaMsgEm: string | null | undefined;
  vistoEm: string | null;
  markedUnread?: boolean;
}): boolean {
  if (p.markedUnread) return true;
  if (!p.ultimaMsgEm || !p.vistoEm) return false;
  const msg = Date.parse(p.ultimaMsgEm);
  const visto = Date.parse(p.vistoEm);
  return Number.isFinite(msg) && Number.isFinite(visto) && msg > visto;
}

/** Une mapas de visto mantendo o maior instante por chave (ex.: visto pessoal × compartilhado). */
export function mesclarVistos(
  ...mapas: Array<Readonly<Record<string, string>> | undefined>
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const mapa of mapas) {
    if (!mapa) continue;
    for (const [k, v] of Object.entries(mapa)) {
      const maior = maxIso(out[k], v);
      if (maior) out[k] = maior;
    }
  }
  return out;
}

/** Define as etiquetas de um chat (empresa/contrato). Lista vazia remove. */
export async function setEtiquetas(slug: string, etiquetas: string[]): Promise<void> {
  const chave = chaveDe(slug);
  const limpas = [...new Set(etiquetas.map((e) => e.trim()).filter(Boolean))];
  await alterarTriage((state) => {
    if (limpas.length > 0) state.etiquetas[chave] = limpas;
    else delete state.etiquetas[chave];
  });
}

/** Acrescenta etiquetas padrão (sugeridas em qualquer conversa), sem duplicar. */
export async function setEtiquetasPadrao(lista: string[]): Promise<string[]> {
  const limpas = [...new Set(lista.map((e) => e.trim()).filter(Boolean))];
  let resultado: string[] = [];
  await alterarTriage((state) => {
    const uniao = [...new Set([...(state.etiquetasPadrao ?? []), ...limpas])];
    state.etiquetasPadrao = uniao;
    resultado = uniao;
  });
  return resultado;
}

/** Ignora/designora um sinal do dia (chave `${slug}|${tipo}`; a parte do slug é normalizada como as demais). */
export async function setSinalIgnorado(chave: string, ignorado: boolean): Promise<void> {
  const idx = chave.lastIndexOf('|');
  const key = idx > 0 ? `${chaveDe(chave.slice(0, idx))}|${chave.slice(idx + 1)}` : chaveDe(chave);
  await alterarTriage((state) => {
    if (ignorado) state.sinaisIgnorados[key] = new Date().toISOString();
    else delete state.sinaisIgnorados[key];
  });
}
