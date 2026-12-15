import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DATA_DIR } from './paths';

export interface RegistroCsat {
  id: string;
  slug: string;
  nota: 1 | 2 | 3 | 4 | 5;
  comentario?: string;
  agente?: string;
  /** Campos do CSAT na resolução (F7); registros antigos não os têm e seguem válidos. */
  chave?: string;
  linha?: string;
  departamentoId?: string;
  telefoneCanonico?: string;
  timestamp: string;
}

const arquivoCsat = (dataDir = DATA_DIR) => join(dataDir, '.csat.jsonl');

export async function registrarCsat(
  input: {
    slug: string;
    nota: number;
    comentario?: string;
    agente?: string;
    chave?: string;
    linha?: string;
    departamentoId?: string;
    telefoneCanonico?: string;
    timestamp?: string;
  },
  dataDir = DATA_DIR,
): Promise<RegistroCsat> {
  const slug = input.slug.trim();
  if (!slug) throw new Error('slug obrigatório');
  const notaNum = Math.round(Number(input.nota));
  if (!Number.isFinite(notaNum) || notaNum < 1 || notaNum > 5) {
    throw new Error('nota deve estar entre 1 e 5');
  }
  const file = arquivoCsat(dataDir);
  await mkdir(dirname(file), { recursive: true });
  const reg: RegistroCsat = {
    id: `csat-${randomUUID().slice(0, 8)}`,
    slug,
    nota: notaNum as 1 | 2 | 3 | 4 | 5,
    ...(input.comentario?.trim() ? { comentario: input.comentario.trim() } : {}),
    ...(input.agente?.trim() ? { agente: input.agente.trim() } : {}),
    ...(input.chave?.trim() ? { chave: input.chave.trim() } : {}),
    ...(input.linha?.trim() ? { linha: input.linha.trim() } : {}),
    ...(input.departamentoId?.trim() ? { departamentoId: input.departamentoId.trim() } : {}),
    ...(input.telefoneCanonico?.trim() ? { telefoneCanonico: input.telefoneCanonico.trim() } : {}),
    timestamp: input.timestamp ?? new Date().toISOString(),
  };
  await appendFile(file, `${JSON.stringify(reg)}\n`, 'utf8');
  return reg;
}

export async function lerCsat(dataDir = DATA_DIR): Promise<RegistroCsat[]> {
  try {
    const raw = await readFile(arquivoCsat(dataDir), 'utf8');
    const out: RegistroCsat[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const reg = JSON.parse(line) as RegistroCsat;
        if (reg && typeof reg.id === 'string' && typeof reg.nota === 'number') out.push(reg);
      } catch {
        /* linha inválida */
      }
    }
    return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  } catch {
    return [];
  }
}

export function resumoCsat(lista: RegistroCsat[]): {
  total: number;
  media: number | null;
  distribuicao: Record<1 | 2 | 3 | 4 | 5, number>;
  porAgente: Record<string, { total: number; soma: number; media: number }>;
  /** Só registros novos (com departamentoId); antigos contam só no total. */
  porDepartamento: Record<string, { total: number; soma: number; media: number }>;
} {
  const distribuicao: Record<1 | 2 | 3 | 4 | 5, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
  const porAgente: Record<string, { total: number; soma: number; media: number }> = {};
  const porDepartamento: Record<string, { total: number; soma: number; media: number }> = {};
  let soma = 0;

  for (const r of lista) {
    const n = r.nota;
    soma += n;
    distribuicao[n]++;
    if (r.agente) {
      const entry = (porAgente[r.agente] ??= { total: 0, soma: 0, media: 0 });
      entry.total++;
      entry.soma += n;
      entry.media = Number((entry.soma / entry.total).toFixed(2));
    }
    if (r.departamentoId) {
      const entry = (porDepartamento[r.departamentoId] ??= { total: 0, soma: 0, media: 0 });
      entry.total++;
      entry.soma += n;
      entry.media = Number((entry.soma / entry.total).toFixed(2));
    }
  }

  return {
    total: lista.length,
    media: lista.length > 0 ? Number((soma / lista.length).toFixed(2)) : null,
    distribuicao,
    porAgente,
    porDepartamento,
  };
}

// ---------- Envios da pesquisa (F7): dedupe 1×/cliente/30 dias ----------

/** Janela do dedupe da pesquisa: uma pergunta por cliente a cada 30 dias. */
export const JANELA_CSAT_MS = 30 * 24 * 60 * 60_000;

/**
 * Um envio da pesquisa, gravado ANTES de ela sair (dedupe forte: se o envio
 * cair no meio, não pergunta de novo). O arquivo é append-only: a resposta
 * entra como linha de patch `{ jobId, respondidoEm, nota }`, fundida na leitura.
 */
export interface EnvioCsat {
  telefoneCanonico: string;
  chave: string;
  slug?: string;
  enviadoEm: string;
  jobId: string;
  respondidoEm?: string;
  nota?: number;
  /** Responsável/departamento à época do envio: carimbam a nota quando ela volta. */
  agente?: string;
  departamentoId?: string;
  linha?: string;
}

const arquivoEnvios = (dataDir = DATA_DIR) => join(dataDir, '.csat-envios.jsonl');

export async function lerEnviosCsat(dataDir = DATA_DIR): Promise<EnvioCsat[]> {
  try {
    const raw = await readFile(arquivoEnvios(dataDir), 'utf8');
    const porJob = new Map<string, EnvioCsat>();
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const e = JSON.parse(line) as Partial<EnvioCsat>;
        if (!e || typeof e.jobId !== 'string' || !e.jobId) continue;
        const atual = porJob.get(e.jobId);
        if (atual) {
          if (e.respondidoEm) atual.respondidoEm = e.respondidoEm;
          if (typeof e.nota === 'number') atual.nota = e.nota;
        } else if (
          typeof e.telefoneCanonico === 'string' && e.telefoneCanonico &&
          typeof e.enviadoEm === 'string' && e.enviadoEm
        ) {
          porJob.set(e.jobId, {
            telefoneCanonico: e.telefoneCanonico,
            chave: typeof e.chave === 'string' ? e.chave : '',
            ...(typeof e.slug === 'string' ? { slug: e.slug } : {}),
            enviadoEm: e.enviadoEm,
            jobId: e.jobId,
            ...(typeof e.respondidoEm === 'string' ? { respondidoEm: e.respondidoEm } : {}),
            ...(typeof e.nota === 'number' ? { nota: e.nota } : {}),
            ...(typeof e.agente === 'string' && e.agente ? { agente: e.agente } : {}),
            ...(typeof e.departamentoId === 'string' && e.departamentoId ? { departamentoId: e.departamentoId } : {}),
            ...(typeof e.linha === 'string' && e.linha ? { linha: e.linha } : {}),
          });
        }
      } catch {
        /* linha inválida */
      }
    }
    return [...porJob.values()].sort((a, b) => b.enviadoEm.localeCompare(a.enviadoEm));
  } catch {
    return [];
  }
}

export async function registrarEnvioCsat(
  envio: Omit<EnvioCsat, 'enviadoEm'> & { enviadoEm?: string },
  dataDir = DATA_DIR,
): Promise<EnvioCsat> {
  const completo: EnvioCsat = { ...envio, enviadoEm: envio.enviadoEm ?? new Date().toISOString() };
  const file = arquivoEnvios(dataDir);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify(completo)}\n`, 'utf8');
  return completo;
}

/** Marca a resposta de um envio (linha de patch no mesmo arquivo append-only). */
export async function marcarEnvioRespondidoCsat(
  jobId: string,
  nota: number,
  respondidoEm = new Date().toISOString(),
  dataDir = DATA_DIR,
): Promise<void> {
  const file = arquivoEnvios(dataDir);
  await mkdir(dirname(file), { recursive: true });
  await appendFile(file, `${JSON.stringify({ jobId, respondidoEm, nota })}\n`, 'utf8');
}

/**
 * Pode perguntar de novo? Não havendo envio para o mesmo telefone nos últimos
 * 30 dias — inclusive entre linhas (o telefone canônico é o mesmo nas duas).
 */
export function devePerguntarCsat(
  envios: readonly EnvioCsat[],
  telefoneCanonico: string | null | undefined,
  agoraMs: number = Date.now(),
): boolean {
  if (!telefoneCanonico) return false;
  return !envios.some((e) => {
    if (e.telefoneCanonico !== telefoneCanonico) return false;
    const t = Date.parse(e.enviadoEm);
    return Number.isFinite(t) && t <= agoraMs && agoraMs - t < JANELA_CSAT_MS;
  });
}

/**
 * Telefone canônico do cliente numa DM: os dígitos do slug (aceita chave
 * composta `linha--dm-…`), resolvendo o LID pelo mapa de telefones do sidecar
 * (`phones`: LID → telefone) quando houver. Grupo ou slug sem dígitos → null
 * (CSAT só nasce em DM).
 */
export function telefoneCanonicoDaDm(
  slug: string,
  phones?: ReadonlyMap<string, string>,
): string | null {
  const bruto = slug.trim();
  const local = bruto.includes("--") ? bruto.slice(bruto.indexOf("--") + 2) : bruto;
  const m = /^dm-(\d+)$/.exec(local);
  if (!m) return null;
  const digitos = m[1]!;
  return phones?.get(digitos) ?? digitos;
}

/** Texto da pergunta (pack `/csat`); o veículo entra quando a ficha o conhece. */
export function textoCsat(veiculo?: string | null): string {
  const v = veiculo ? veiculo.replace(/\s+/g, ' ').trim() : '';
  const meio = v
    ? `Como foi o atendimento com o seu ${v}?`
    : 'Como foi o atendimento?';
  return `${meio} Responde com uma nota de 1 a 5 por aqui. Se quiser, conta o motivo.`;
}

/**
 * Resposta do cliente na conversa: só um inteiro 1–5, opcionalmente seguido de
 * comentário no mesmo balão ("2 - demorou", "5 ótimo"). Fora disso é conversa
 * normal e devolve null.
 */
export function parseRespostaCsat(texto: string): { nota: 1 | 2 | 3 | 4 | 5; comentario?: string } | null {
  const m = /^\s*([1-5])(?![0-9])(?:\s*[.\-–—:)]\s*|\s+|$)([\s\S]*)$/.exec(texto);
  if (!m) return null;
  const nota = Number(m[1]) as 1 | 2 | 3 | 4 | 5;
  const comentario = (m[2] ?? '').trim() || undefined;
  return comentario ? { nota, comentario } : { nota };
}
