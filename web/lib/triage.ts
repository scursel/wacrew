import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';
import { slugify } from './slug';

/** Modo do agente de triagem por chat: ausente = 'off' (não lê). */
export type AgenteModo = 'off' | 'issue' | 'pr';
/** Quem executa a issue quando o operador aprova: ausente = 'claude'. */
export type AgenteExecutor = 'claude' | 'copilot';
/** Ciclo de vida explícito da conversa na inbox. */
export type StatusConversa = 'aberta' | 'pendente' | 'adiada' | 'resolvida';

/** Estado de triagem do painel (slug = grupo). Arquivo do painel; o coletor não toca. */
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
  agente: Record<string, AgenteModo>; // slug -> modo do agente de triagem (ausente = off)
  executor: Record<string, AgenteExecutor>; // slug -> executor da issue (ausente = claude)
  latenciaMaxima: Record<string, number>; // slug -> teto (s) da latência humana da entrega (ausente = padrão)
  sinaisIgnorados: Record<string, string>; // chave "${slug}|${tipo}" -> ISO timestamp de quando foi ignorado
}

function emptyState(): TriageState {
  return { resolved: {}, status: {}, snoozedUntil: {}, markedUnread: {}, muted: {}, notes: {}, lastSeen: {}, copilot: {}, alertar: {}, autonomo: {}, typos: {}, memorySources: {}, etiquetas: {}, agente: {}, executor: {}, latenciaMaxima: {}, sinaisIgnorados: {} };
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
const isAgenteModo = (v: unknown): v is AgenteModo => v === 'issue' || v === 'pr';
const isExecutor = (v: unknown): v is AgenteExecutor => v === 'copilot';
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
    agente: pick(parsed.agente, isAgenteModo),
    executor: pick(parsed.executor, isExecutor),
    latenciaMaxima: pick(parsed.latenciaMaxima, isPositivo),
    sinaisIgnorados: pick(parsed.sinaisIgnorados, isString),
  };
}

/** Lê o estado de triagem (default vazio se não existir ou estiver corrompido). */
export async function readTriage(): Promise<TriageState> {
  try {
    return normalizeTriage(JSON.parse(await readFile(TRIAGE_FILE, 'utf8')));
  } catch {
    return emptyState();
  }
}

async function alterarTriage(fn: (state: TriageState) => void): Promise<void> {
  await alterarJsonAtomico(TRIAGE_FILE, emptyState, fn, { normalizar: normalizeTriage });
}

/** Marca resolvido até o timestamp; passe '' para desfazer (remove a entrada). */
export async function setResolved(slug: string, isoTimestamp: string): Promise<void> {
  await alterarTriage((state) => {
    if (isoTimestamp) {
      state.resolved[slug] = isoTimestamp;
      state.status[slug] = 'resolvida';
      delete state.snoozedUntil[slug];
    } else {
      delete state.resolved[slug];
      if (state.status[slug] === 'resolvida') delete state.status[slug];
    }
  });
}

/** Define o status explícito da conversa (null volta ao padrão 'aberta'). */
export async function setStatus(slug: string, status: StatusConversa | null): Promise<void> {
  await alterarTriage((state) => {
    if (!status || status === 'aberta') {
      delete state.status[slug];
      delete state.snoozedUntil[slug];
    } else {
      state.status[slug] = status;
      if (status !== 'adiada') delete state.snoozedUntil[slug];
    }
  });
}

/** Adia a conversa até `untilIso`; passe null/vazio para remover o adiamento. */
export async function setSnooze(slug: string, untilIso: string | null): Promise<void> {
  await alterarTriage((state) => {
    if (untilIso) {
      state.snoozedUntil[slug] = untilIso;
      state.status[slug] = 'adiada';
    } else {
      delete state.snoozedUntil[slug];
      if (state.status[slug] === 'adiada') delete state.status[slug];
    }
  });
}

/** Marca/desmarca manualmente a conversa como não lida. */
export async function setMarkedUnread(slug: string, unread: boolean): Promise<void> {
  await alterarTriage((state) => {
    if (unread) state.markedUnread[slug] = true;
    else delete state.markedUnread[slug];
  });
}

/** Silencia/dessilencia um grupo (coleta mas não alerta). */
export async function setMuted(slug: string, muted: boolean): Promise<void> {
  await alterarTriage((state) => {
    if (muted) state.muted[slug] = true;
    else delete state.muted[slug];
  });
}

/** Liga/desliga o copiloto de IA de um grupo (opt-in por grupo; default = ausente = desligado). */
export async function setCopilot(slug: string, enabled: boolean): Promise<void> {
  await alterarTriage((state) => {
    if (enabled) state.copilot[slug] = true;
    else delete state.copilot[slug];
  });
}

/** Liga/desliga o alerta (notificação no Mac) de um chat — grupo ou DM (opt-in por conversa).
 * Normaliza a chave com slugify: o notifier faz fs.watch em data/<slug>/, então um nome de
 * grupo cru ("Acme Corp") como chave geraria ENOENT. slugify é idempotente sobre slugs
 * e dm-<id> já válidos, e converte nome→slug (acme-corp), batendo com a pasta real. */
export async function setAlert(slug: string, enabled: boolean): Promise<void> {
  const key = slugify(slug);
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
  const key = slugify(slug);
  await alterarTriage((state) => {
    if (enabled) state.autonomo[key] = true;
    else delete state.autonomo[key];
  });
}

/** Liga/desliga o TYPO PROPOSITAL de um chat (o motor de entrega humanizada erra de propósito
 * às vezes). Default ausente = OFF. Mesma normalização de chave do setAlert/setAutonomo (slugify
 * idempotente). */
export async function setTypos(slug: string, enabled: boolean): Promise<void> {
  const key = slugify(slug);
  await alterarTriage((state) => {
    if (enabled) state.typos[key] = true;
    else delete state.typos[key];
  });
}

/** Teto (segundos) da latência humana das entregas do chat; null volta ao padrão. */
export async function setLatenciaMaxima(slug: string, segundos: number | null): Promise<void> {
  const key = slugify(slug);
  await alterarTriage((state) => {
    if (segundos && segundos > 0) state.latenciaMaxima[key] = Math.round(segundos);
    else delete state.latenciaMaxima[key];
  });
}

/** Define a nota livre de um grupo; nota vazia remove a entrada. */
export async function setNote(slug: string, note: string): Promise<void> {
  const clean = note.trim();
  await alterarTriage((state) => {
    if (clean) state.notes[slug] = clean;
    else delete state.notes[slug];
  });
}

/** Registra a última visita ao grupo; passe '' para limpar. */
export async function setLastSeen(slug: string, isoTimestamp: string): Promise<void> {
  await alterarTriage((state) => {
    if (isoTimestamp) {
      state.lastSeen[slug] = isoTimestamp;
      delete state.markedUnread[slug];
    } else {
      delete state.lastSeen[slug];
    }
  });
}

/** Define as fontes de memória vinculadas ao grupo (lista de dirs absolutos). Lista vazia remove. */
export async function setMemorySources(slug: string, dirs: string[]): Promise<void> {
  if (!dirs.every((d) => typeof d === 'string')) throw new Error('dirs inválidos');
  const clean = dirs.filter(Boolean);
  await alterarTriage((state) => {
    if (clean.length > 0) state.memorySources[slug] = clean;
    else delete state.memorySources[slug];
  });
}

/** Define as etiquetas de um chat (empresa/contrato). Lista vazia remove. */
export async function setEtiquetas(slug: string, etiquetas: string[]): Promise<void> {
  const limpas = [...new Set(etiquetas.map((e) => e.trim()).filter(Boolean))];
  await alterarTriage((state) => {
    if (limpas.length > 0) state.etiquetas[slug] = limpas;
    else delete state.etiquetas[slug];
  });
}

/** Define o modo do agente de triagem do chat. 'off' (default) remove a chave. */
export async function setAgente(slug: string, modo: AgenteModo): Promise<void> {
  const key = slugify(slug);
  await alterarTriage((state) => {
    if (modo === 'off') delete state.agente[key];
    else state.agente[key] = modo;
  });
}

/** Define quem executa as issues aprovadas do chat. 'claude' (default) remove a chave. */
export async function setExecutor(slug: string, executor: AgenteExecutor): Promise<void> {
  const key = slugify(slug);
  await alterarTriage((state) => {
    if (executor === 'claude') delete state.executor[key];
    else state.executor[key] = executor;
  });
}

/** Ignora/designora um sinal do dia (chave `${slug}|${tipo}`). */
export async function setSinalIgnorado(chave: string, ignorado: boolean): Promise<void> {
  await alterarTriage((state) => {
    if (ignorado) state.sinaisIgnorados[chave] = new Date().toISOString();
    else delete state.sinaisIgnorados[chave];
  });
}
