import { CONTROL_URL } from "./paths";

/**
 * Cliente dos envios aprováveis do coletor (spec L6, infra comum).
 * Espelha o contrato de `src/app/jobs.ts` do coletor; o painel só lista,
 * aprova e dispensa — quem envia é sempre o Agendador pela fila humanizada.
 * Leitura segue o padrão de `entregasVivas`: falha vira lista vazia silenciosa
 * (o selo some, a compra de briga é do card quando ele carrega de verdade).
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
}

async function chamarJobs<T = unknown>(caminho: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${CONTROL_URL}${caminho}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `coletor respondeu ${res.status}`);
  return data;
}

/** Jobs do coletor (todas as linhas a partir da fatia 3; hoje a principal). */
export async function listarJobs(estado?: EstadoJob): Promise<JobPainel[]> {
  try {
    const q = estado ? `?estado=${encodeURIComponent(estado)}` : "";
    const data = await chamarJobs<{ jobs?: JobPainel[] }>(`/jobs${q}`);
    return data.jobs ?? [];
  } catch {
    return [];
  }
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
}

/** Cria um job no coletor (o envio continua sendo dele, pela fila humanizada). */
export async function criarJob(novo: NovoJobPainel): Promise<JobPainel> {
  const data = await chamarJobs<{ job: JobPainel }>("/jobs", {
    method: "POST",
    body: JSON.stringify(novo),
  });
  return data.job;
}

export async function aprovarJob(id: string, executarEm?: string): Promise<JobPainel> {
  const data = await chamarJobs<{ job: JobPainel }>(`/jobs/${encodeURIComponent(id)}/aprovar`, {
    method: "POST",
    body: JSON.stringify(executarEm ? { executarEm } : {}),
  });
  return data.job;
}

export async function dispensarJob(id: string): Promise<JobPainel> {
  const data = await chamarJobs<{ job: JobPainel }>(`/jobs/${encodeURIComponent(id)}/dispensar`, {
    method: "POST",
    body: "{}",
  });
  return data.job;
}
