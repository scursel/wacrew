import { randomUUID } from 'node:crypto';
import { mkdir, open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Escrita atômica de JSON (tmp + rename) para os sidecars do coletor.
 * Espelho do helper do painel (web/lib/json-store) — os dois lados escrevem
 * nos mesmos diretórios e a atomicidade evita leitura de arquivo pela metade.
 */
export async function writeJsonAtomicNode(path: string, data: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}.${randomUUID()}.tmp`);
  await writeFile(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  await rename(tmp, path);
}

const filas = new Map<string, Promise<void>>();

const LOCK_TTL_MS = 30_000;
const LOCK_ESPERA_MS = 20_000;
const LOCK_POLL_MS = 10;

function caminhoDoLock(path: string): string {
  // Diretório oculto: não polui os diretórios de conversa lidos por radar/reconciliador.
  return join(dirname(path), '.wac-locks', `${Buffer.from(path).toString('hex').slice(-64)}.lock`);
}

async function donoVivo(pid: number): Promise<boolean> {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

async function lockObsoleto(lock: string): Promise<boolean> {
  let conteudo: string;
  let idade: number;
  try {
    const info = await stat(lock);
    idade = Date.now() - info.mtimeMs;
    conteudo = await readFile(lock, 'utf8');
  } catch {
    return false; // sumiu: próximo laço tenta de novo
  }
  if (idade > LOCK_TTL_MS) return true;
  try {
    const { pid } = JSON.parse(conteudo) as { pid?: number };
    return typeof pid === 'number' ? !(await donoVivo(pid)) : false;
  } catch {
    return false; // escrito agora há pouco por outro processo
  }
}

async function adquirirLockDeArquivo(lock: string): Promise<() => Promise<void>> {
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
      return async () => {
        try {
          const atual = await readFile(lock, 'utf8');
          if (JSON.parse(atual).token === token) await unlink(lock);
        } catch {
          /* já liberado ou substituído */
        }
      };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    if (await lockObsoleto(lock)) {
      // Renomear antes de apagar: só um concorrente vence a corrida pelo lock obsoleto.
      const descarte = `${lock}.obsoleto-${process.pid}-${randomUUID()}`;
      try {
        await rename(lock, descarte);
        await unlink(descarte);
      } catch {
        /* outro concorrente já limpou */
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
export function serializarArquivo<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(path) ?? Promise.resolve();
  const resultado = anterior.then(async () => {
    const liberar = await adquirirLockDeArquivo(caminhoDoLock(path));
    try {
      return await fn();
    } finally {
      await liberar();
    }
  });
  const concluida = resultado.then(
    () => {},
    () => {},
  );
  filas.set(path, concluida);
  void concluida.then(() => {
    if (filas.get(path) === concluida) filas.delete(path);
  });
  return resultado;
}
