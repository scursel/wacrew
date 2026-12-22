import { randomUUID } from 'node:crypto';
import {
  link,
  mkdir,
  open,
  readFile,
  rename,
  stat,
  unlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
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
export function serializarArquivo<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const anterior = filas.get(path) ?? Promise.resolve();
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
  filas.set(path, concluida);
  void concluida.then(() => {
    if (filas.get(path) === concluida) filas.delete(path);
  });
  return resultado;
}
