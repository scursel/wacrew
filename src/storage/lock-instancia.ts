import { randomUUID } from 'node:crypto';
import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

/** Início do processo (jiffies desde o boot, campo 22 do /proc/<pid>/stat); '' se ilegível. */
function inicioDe(pid: number | string): string {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fim = stat.lastIndexOf(')');
    return stat.slice(fim + 2).split(' ')[19] ?? '';
  } catch {
    return '';
  }
}

function donoVivo(pid: number, inicioDono: string): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  if (pid === process.pid) return true;
  if (!inicioDono) return true;
  return inicioDe(pid) === inicioDono;
}

export function arquivoLockInstancia(dataDir: string): string {
  return join(dataDir, '.collector.lock');
}

/**
 * Lock de instância única do coletor (por DATA_DIR). Usa `link()` de um
 * temporário já preenchido para publicar de forma atômica, e grava pid +
 * início do processo para detectar dono morto (container que reiniciou com o
 * mesmo pid do volume). Devolve a função que libera o lock.
 */
export function adquirirLockInstancia(arquivo: string): () => void {
  mkdirSync(dirname(arquivo), { recursive: true });
  const meuToken = `${process.pid} ${inicioDe(process.pid)}`;
  const liberar = (): void => {
    try {
      if (readFileSync(arquivo, 'utf8').trim() === meuToken.trim()) unlinkSync(arquivo);
    } catch {
      /* já saiu ou foi substituído */
    }
  };

  for (let tentativa = 0; tentativa < 5; tentativa += 1) {
    const tmpLock = `${arquivo}.tmp-${process.pid}-${randomUUID()}`;
    try {
      const fd = openSync(tmpLock, 'wx');
      writeFileSync(fd, `${meuToken}\n`);
      closeSync(fd);
      try {
        // link() falha com EEXIST se o lock já existe; publicar é atômico.
        linkSync(tmpLock, arquivo);
      } finally {
        try {
          unlinkSync(tmpLock);
        } catch {
          /* temporário */
        }
      }
      return liberar;
    } catch (e) {
      try {
        unlinkSync(tmpLock);
      } catch {
        /* temporário */
      }
      const code = (e as NodeJS.ErrnoException).code;
      if (code !== 'EEXIST') throw e;
      let dono = Number.NaN;
      let inicioDono = '';
      try {
        const [p, ini] = readFileSync(arquivo, 'utf8').trim().split(/\s+/);
        dono = Number(p);
        inicioDono = ini ?? '';
      } catch {
        /* dono sumiu */
      }
      if (donoVivo(dono, inicioDono)) {
        throw new Error(
          `já existe um coletor rodando para este DATA_DIR (pid ${dono}) — lock em ${arquivo}`,
        );
      }
      // Renomear antes de apagar: só um concorrente vence a corrida pelo lock morto.
      const descarte = `${arquivo}.morto-${process.pid}-${randomUUID()}`;
      try {
        renameSync(arquivo, descarte);
      } catch {
        /* outro concorrente já limpou */
      }
      try {
        unlinkSync(descarte);
      } catch {
        /* já removido */
      }
    }
  }
  throw new Error(`não consegui adquirir o lock de instância em ${arquivo}`);
}
