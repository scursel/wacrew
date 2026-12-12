import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from '../json-store';
import { DATA_DIR } from '../paths';

export type StatusDisponibilidade = 'online' | 'ocupado' | 'offline';

const arquivoDisp = (dataDir = DATA_DIR) => join(dataDir, '.equipe', 'disponibilidade.json');
const arquivoRR = (dataDir = DATA_DIR) => join(dataDir, '.equipe', 'round-robin.json');

export async function lerDisponibilidade(dataDir = DATA_DIR): Promise<Record<string, StatusDisponibilidade>> {
  try {
    const parsed = JSON.parse(await readFile(arquivoDisp(dataDir), 'utf8')) as Record<string, unknown>;
    const out: Record<string, StatusDisponibilidade> = {};
    for (const [k, v] of Object.entries(parsed ?? {})) {
      if (v === 'online' || v === 'ocupado' || v === 'offline') out[k] = v;
    }
    return out;
  } catch {
    return {};
  }
}

export async function definirDisponibilidade(
  login: string,
  status: StatusDisponibilidade,
  dataDir = DATA_DIR,
): Promise<Record<string, StatusDisponibilidade>> {
  return alterarJsonAtomico<Record<string, StatusDisponibilidade>>(arquivoDisp(dataDir), {}, (atual) => {
    if (!atual || typeof atual !== 'object' || Array.isArray(atual)) throw new Error('disponibilidade inválida');
    atual[login] = status;
  });
}

export async function escolherProximoRoundRobin(
  departamentoId: string,
  membros: string[],
  disp?: Record<string, StatusDisponibilidade>,
  dataDir = DATA_DIR,
): Promise<string | null> {
  if (membros.length === 0) return null;
  const mapaDisp = disp ?? (await lerDisponibilidade(dataDir));
  // Sem registro de disponibilidade vale 'online' — o mesmo default da API
  // (GET /api/atendimento/disponibilidade) e da sidebar. Só 'ocupado'/'offline'
  // explícitos tiram a pessoa da rotação.
  const elegiveis = membros.filter((m) => (mapaDisp[m] ?? 'online') === 'online');
  if (elegiveis.length === 0) return null;

  let escolhido: string | null = null;
  // O cursor guarda o login do último escolhido, não um índice: índice trocava de
  // pessoa quando um membro saía ou entrava. Número gravado por versão antiga era
  // o índice do próximo na lista da época — vale uma vez e já grava login.
  await alterarJsonAtomico<Record<string, string | number>>(arquivoRR(dataDir), {}, (rr) => {
    if (!rr || typeof rr !== 'object' || Array.isArray(rr)) throw new Error('round-robin inválido');
    const ultimo = rr[departamentoId];
    let idx: number;
    if (typeof ultimo === 'number' && Number.isFinite(ultimo)) {
      const n = elegiveis.length;
      idx = ((Math.floor(ultimo) % n) + n) % n;
    } else {
      const idxUltimo = typeof ultimo === 'string' ? elegiveis.indexOf(ultimo) : -1;
      idx = (idxUltimo + 1) % elegiveis.length;
    }
    escolhido = elegiveis[idx] ?? null;
    if (escolhido) rr[departamentoId] = escolhido;
  });
  return escolhido;
}
