import { randomUUID } from 'node:crypto';
import { link, mkdir, open, readFile, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Escreve JSON de forma atômica (tmp + rename), criando o diretório se preciso.
 * Compartilhado pelos stores do painel (triagem, checkpoint do agente, etc.).
 * Temp name é único por processo e UUID para evitar colisão em escritas concorrentes.
 */
export async function writeJsonAtomic(path: string, data: unknown, opts: { mode?: number } = {}): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}.${randomUUID()}.tmp`);
  // `mode` vale já no temporário: arquivo de segredo nunca existe legível por outros.
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: 'utf8', ...(opts.mode ? { mode: opts.mode } : {}) });
  await rename(tmp, path);
}

const filasPorArquivo = new Map<string, Promise<unknown>>();

function ttlDoLock(): number {
  const bruto = Number(process.env.WAC_LOCK_TTL_MS);
  return Number.isFinite(bruto) && bruto > 0 ? bruto : 30_000;
}
const LOCK_ESPERA_MS = 20_000;
const LOCK_POLL_MS = 10;

function caminhoDoLock(path: string): string {
  // Diretório oculto: não polui os diretórios de conversa lidos por radar/reconciliador.
  return join(dirname(path), '.wac-locks', `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
}

async function donoVivo(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  // Outra instância do módulo no mesmo processo também é dono vivo: o lock
  // entre elas é decidido pelo arquivo (open 'wx') e pelo TTL, não pelo PID.
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function lockObsoleto(lock: string): Promise<string | null> {
  let conteudo: string;
  let idade: number;
  try {
    const info = await stat(lock);
    idade = Date.now() - info.mtimeMs;
    conteudo = await readFile(lock, 'utf8');
  } catch {
    return null; // sumiu: próximo laço tenta de novo
  }
  if (idade > ttlDoLock()) return conteudo;
  try {
    const { pid } = JSON.parse(conteudo) as { pid?: number };
    return typeof pid === 'number' && !(await donoVivo(pid)) ? conteudo : null;
  } catch {
    return null; // escrito agora há pouco por outro processo
  }
}

async function adquirirLockDeArquivo(
  lock: string,
): Promise<{ liberar: () => Promise<void>; renovar: () => Promise<void> }> {
  await mkdir(dirname(lock), { recursive: true });
  const token = `${process.pid} ${randomUUID()}`;
  const limite = Date.now() + LOCK_ESPERA_MS;
  for (;;) {
    try {
      const fd = await open(lock, 'wx');
      try {
        await fd.writeFile(JSON.stringify({ pid: process.pid, token, at: Date.now() }));
      } finally {
        await fd.close();
      }
      const renovar = async () => {
        try {
          const atual = await readFile(lock, 'utf8');
          if (JSON.parse(atual).token !== token) return;
          const agora = new Date();
          await utimes(lock, agora, agora);
        } catch {
          /* lock sumiu ou foi substituído */
        }
      };
      const liberar = async () => {
        try {
          const atual = await readFile(lock, 'utf8');
          if (JSON.parse(atual).token === token) await unlink(lock);
        } catch {
          /* já liberado ou substituído */
        }
      };
      return { liberar, renovar };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const obsoleto = await lockObsoleto(lock);
    if (obsoleto !== null) {
      // Renomear antes de apagar: só um concorrente vence a corrida pelo lock obsoleto.
      const descarte = `${lock}.obsoleto-${process.pid}-${randomUUID()}`;
      try {
        await rename(lock, descarte);
      } catch {
        continue; /* outro concorrente já limpou */
      }
      let lido: string | null = null;
      try {
        lido = await readFile(descarte, 'utf8');
      } catch {
        /* sumiu */
      }
      if (lido !== obsoleto) {
        // Entre verificar e renomear, um concorrente pode ter criado um lock
        // novo e o rename o roubou: devolve sem sobrescrever o caminho ocupado.
        try {
          await link(descarte, lock);
        } catch {
          /* caminho já ocupado por outro lock */
        }
        await unlink(descarte).catch(() => {});
      } else {
        await unlink(descarte).catch(() => {});
      }
      continue;
    }
    if (Date.now() > limite) throw new Error(`lock de arquivo não liberado a tempo: ${lock}`);
    await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
  }
}

/**
 * Serializa operações sobre o mesmo arquivo no processo (fila) e entre
 * processos (lockfile), inclusive após falhas. O lock cobre a transação
 * inteira entregue a `fn`; liberar é sempre feito em `finally`.
 */
export function serializarPorArquivo<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filasPorArquivo.get(path) ?? Promise.resolve();
  const resultado = anterior.then(async () => {
    const { liberar, renovar } = await adquirirLockDeArquivo(caminhoDoLock(path));
    const heartbeat = setInterval(
      () => {
        void renovar();
      },
      Math.max(10, Math.floor(ttlDoLock() / 3)),
    );
    try {
      return await fn();
    } finally {
      clearInterval(heartbeat);
      await liberar();
    }
  });
  const concluida = resultado.then(
    () => {},
    () => {},
  );
  filasPorArquivo.set(path, concluida);
  void concluida.then(() => {
    if (filasPorArquivo.get(path) === concluida) filasPorArquivo.delete(path);
  });
  return resultado;
}

/**
 * Lê JSON com fail-closed (só usa `fallback` em ENOENT; erro de I/O ou JSON
 * inválido falha sem zerar o arquivo), aplica `mutator` e grava atomicamente
 * dentro de uma fila por arquivo (com lock entre processos).
 */
export async function alterarJsonAtomico<T>(
  path: string,
  fallback: T | (() => T),
  mutator: (atual: T) => T | void | Promise<T | void>,
  opts: { mode?: number; normalizar?: (raw: unknown) => T } = {},
): Promise<T> {
  return serializarPorArquivo(path, async () => {
    let atual: T;
    try {
      const raw = await readFile(path, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      atual = opts.normalizar ? opts.normalizar(parsed) : (parsed as T);
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') {
        atual = typeof fallback === 'function' ? (fallback as () => T)() : structuredClone(fallback);
      } else {
        throw e;
      }
    }
    const resultado = await mutator(atual);
    const proximo = resultado === undefined ? atual : resultado;
    await writeJsonAtomic(path, proximo, opts);
    return proximo;
  });
}
