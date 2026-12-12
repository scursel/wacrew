import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { serializarPorArquivo } from '../json-store';
import { DATA_DIR } from '../paths';

export interface NotificacaoInterna {
  id: string;
  para: string;
  tipo: 'mencao' | 'delegacao' | 'csat' | 'sla';
  slug: string;
  de: string;
  deNome: string;
  texto: string;
  timestamp: string;
  lida?: boolean;
}

const arquivoNotificacoes = (dataDir = DATA_DIR) => join(dataDir, '.equipe', 'notificacoes.jsonl');

async function lerTodas(dataDir = DATA_DIR): Promise<NotificacaoInterna[]> {
  try {
    const raw = await readFile(arquivoNotificacoes(dataDir), 'utf8');
    const out: NotificacaoInterna[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const n = JSON.parse(line) as NotificacaoInterna;
        if (n && typeof n.id === 'string' && typeof n.para === 'string') out.push(n);
      } catch {
        /* linha corrompida */
      }
    }
    return out;
  } catch {
    return [];
  }
}

export async function notificarAgente(
  input: Omit<NotificacaoInterna, 'id' | 'timestamp' | 'lida'>,
  dataDir = DATA_DIR,
): Promise<NotificacaoInterna> {
  const file = arquivoNotificacoes(dataDir);
  await mkdir(dirname(file), { recursive: true });
  const item: NotificacaoInterna = {
    id: `ni-${randomUUID()}`,
    ...input,
    timestamp: new Date().toISOString(),
    lida: false,
  };
  await appendFile(file, `${JSON.stringify(item)}\n`, 'utf8');
  return item;
}

export async function lerNotificacoesAgente(login: string, dataDir = DATA_DIR): Promise<NotificacaoInterna[]> {
  const todas = await lerTodas(dataDir);
  return todas
    .filter((n) => n.para === login)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 50);
}

const MAX_NOTIFICACOES = 500;

async function escreverJsonlAtomico(file: string, itens: NotificacaoInterna[]): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const tmp = join(dirname(file), `.${process.pid}.${randomUUID()}.tmp`);
  const body = itens.length > 0 ? `${itens.map((n) => JSON.stringify(n)).join('\n')}\n` : '';
  await writeFile(tmp, body, 'utf8');
  await rename(tmp, file);
}

export async function marcarNotificacoesLidas(login: string, dataDir = DATA_DIR): Promise<void> {
  const file = arquivoNotificacoes(dataDir);
  await serializarPorArquivo(file, async () => {
    const todas = await lerTodas(dataDir);
    if (todas.length === 0) return;
    const atualizadas = todas
      .map((n) => (n.para === login ? { ...n, lida: true } : n))
      .slice(-MAX_NOTIFICACOES);
    await escreverJsonlAtomico(file, atualizadas);
  });
}
