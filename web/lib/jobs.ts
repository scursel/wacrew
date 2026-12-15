import { linhaDeChave, linhasAtivas } from "./linhas";
import { controlUrlDaLinha, registroDeLinhas } from "./paths";

/**
 * Cliente dos envios aprováveis do coletor (spec L6, infra comum).
 * Espelha o contrato de `src/app/jobs.ts` do coletor; o painel só lista,
 * aprova e dispensa — quem envia é sempre o Agendador pela fila humanizada.
 *
 * Multi-linha (F1): cada linha tem seu coletor e seu `.jobs.json`. Criar roteia
 * pela linha DA CHAVE (nunca pela porta padrão); listar varre as linhas ativas
 * e funde (linha fora do ar some, como `entregasVivas`); aprovar/dispensar
 * resolvem a linha-dona pelo id (busca nas linhas) ou pela `linha` explícita.
 * Com 1 linha o comportamento é o de hoje (só a padrão é consultada).
 */

export type EstadoJob =
  | "aguardando_aprovacao"
  | "agendada"
  | "enviando"
  | "enviada"
  | "cancelada"
  | "falha";

export interface JobPainel {
  id: string;
  tipo: "ausencia" | "followup-orcamento" | "csat" | "posvenda" | "agendamento";
  chave: string;
  slug: string;
  jid: string;
  texto: string;
  executarEm: string;
  estado: EstadoJob;
  motivoCancelamento?: string;
  criadoEm: string;
  criadoPor: string;
  aprovadoEm?: string;
  tentativas: number;
  payload?: Record<string, unknown>;
  /** Linha dona do job (multi-linha): anotada pelo painel na leitura/criação. */
  linha?: string;
}

async function chamarJobs<T = unknown>(linhaId: string, caminho: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${controlUrlDaLinha(linhaId)}${caminho}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `coletor respondeu ${res.status}`);
  return data;
}

function linhasParaVarredura(): string[] {
  try {
    return linhasAtivas(registroDeLinhas()).map((l) => l.id);
  } catch {
    // Registro inválido (503 no painel): listar jobs não inventa linha.
    throw new Error("registro de linhas inválido");
  }
}

/** Jobs de UMA linha (falha → lista vazia silenciosa, como o padrão de entregas). */
async function listarJobsDaLinha(linhaId: string, estado?: EstadoJob): Promise<JobPainel[]> {
  try {
    return await listarJobsDaLinhaEstrito(linhaId, estado);
  } catch {
    return [];
  }
}

/**
 * Leitura estrita de uma linha: propaga falha de rede/coletor e rejeita corpo
 * sem array `jobs` (não vira []). Use na retomada de follow-ups —
 * indisponibilidade não pode virar “zero jobs” e gerar duplicatas. Os demais
 * leitores continuam em `listarJobs` tolerante.
 */
export async function listarJobsDaLinhaEstrito(
  linhaId: string,
  estado?: EstadoJob,
): Promise<JobPainel[]> {
  const q = estado ? `?estado=${encodeURIComponent(estado)}` : "";
  const data = await chamarJobs<{ jobs?: unknown }>(linhaId, `/jobs${q}`);
  if (!data || typeof data !== "object" || !Array.isArray(data.jobs)) {
    throw new Error("resposta de jobs inválida");
  }
  return (data.jobs as JobPainel[]).map((j) => ({ ...j, linha: j.linha ?? linhaId }));
}

/** Todos os jobs das linhas ativas (funde; uma linha fora do ar some da lista). */
export async function listarJobs(estado?: EstadoJob): Promise<JobPainel[]> {
  let ids: string[];
  try {
    ids = linhasParaVarredura();
  } catch {
    return [];
  }
  const porLinha = await Promise.all(ids.map((id) => listarJobsDaLinha(id, estado)));
  return porLinha.flat();
}

export interface NovoJobPainel {
  tipo: JobPainel["tipo"];
  chave: string;
  slug: string;
  jid: string;
  texto: string;
  executarEm?: string;
  estado?: "agendada" | "aguardando_aprovacao";
  criadoPor?: string;
  payload?: Record<string, unknown>;
  /** Linha explícita (quando a chave é slug puro de linha não-padrão). */
  linha?: string;
}

/** Linha de um job novo: explícita > payload.linha > linha da chave. */
export function linhaDoNovoJob(novo: Pick<NovoJobPainel, "chave" | "linha" | "payload">): string {
  if (novo.linha) return novo.linha;
  const doPayload = novo.payload?.linha;
  if (typeof doPayload === "string" && doPayload) return doPayload;
  return linhaDeChave(novo.chave, registroDeLinhas());
}

/** Cria um job no coletor DA LINHA da conversa (o envio continua sendo dele). */
export async function criarJob(novo: NovoJobPainel): Promise<JobPainel> {
  const linhaId = linhaDoNovoJob(novo);
  const data = await chamarJobs<{ job: JobPainel }>(linhaId, "/jobs", {
    method: "POST",
    body: JSON.stringify({ ...novo, linha: linhaId }),
  });
  return { ...data.job, linha: data.job.linha ?? linhaId };
}

/** Linha dona de um job existente: busca o id nas linhas ativas. */
export async function linhaDonaDoJob(id: string): Promise<string | null> {
  let ids: string[];
  try {
    ids = linhasParaVarredura();
  } catch {
    return null;
  }
  const porLinha = await Promise.all(ids.map(async (linhaId) => ({ linhaId, jobs: await listarJobsDaLinha(linhaId) })));
  const dono = porLinha.find(({ jobs }) => jobs.some((j) => j.id === id));
  return dono?.linhaId ?? null;
}

async function decidirJob(
  id: string,
  acao: "aprovar" | "dispensar",
  executarEm: string | undefined,
  linha?: string,
): Promise<JobPainel> {
  const linhaId = linha ?? (await linhaDonaDoJob(id));
  if (!linhaId) throw new Error("job não encontrado ou já decidido");
  const data = await chamarJobs<{ job: JobPainel }>(linhaId, `/jobs/${encodeURIComponent(id)}/${acao}`, {
    method: "POST",
    body: JSON.stringify(acao === "aprovar" && executarEm ? { executarEm } : {}),
  });
  return { ...data.job, linha: data.job.linha ?? linhaId };
}

export async function aprovarJob(id: string, executarEm?: string, linha?: string): Promise<JobPainel> {
  return decidirJob(id, "aprovar", executarEm, linha);
}

export async function dispensarJob(id: string, linha?: string): Promise<JobPainel> {
  return decidirJob(id, "dispensar", undefined, linha);
}
