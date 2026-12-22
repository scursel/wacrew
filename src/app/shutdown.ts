/**
 * Encerramento gracioso: rastreia promessas em voo, fecha o servidor com
 * prazo e faz flush dos stores antes de sair. O `process.exit` só é chamado
 * depois de drenar o trabalho ou esgotar o prazo total.
 */

export const SHUTDOWN_TIMEOUT_MS = 10_000;

export interface Rastreador {
  /** Registra uma promessa em voo; remove ao assentar (resolve ou rejeita). */
  rastrear<T>(p: Promise<T>): Promise<T>;
  /** Espera todas as promessas em voo atuais (e as que surgirem durante a espera). */
  aguardar(): Promise<void>;
  pendentes(): number;
}

export function criarRastreador(): Rastreador {
  const emVoo = new Set<Promise<unknown>>();
  return {
    rastrear<T>(p: Promise<T>): Promise<T> {
      emVoo.add(p);
      const limpar = () => {
        emVoo.delete(p);
      };
      p.then(limpar, limpar);
      return p;
    },
    async aguardar(): Promise<void> {
      while (emVoo.size > 0) {
        await Promise.allSettled([...emVoo]);
      }
    },
    pendentes: () => emVoo.size,
  };
}

export interface OpcoesShutdown {
  /** Para timers/pollers de cada módulo (síncrono). */
  parar?: Array<() => void>;
  /**
   * Para módulos assíncronos (ex.: `fila.parar()`), antes de fechar o
   * servidor — aborta tickets e libera requests abertos. Recebe prazo curto.
   */
  pararAsync?: Array<() => Promise<void>>;
  /** Fecha o servidor aceitando conexões (pode travar se houver keep-alive). */
  fecharServidor?: () => Promise<void>;
  /** Drena promessas em voo (collector, handlers). */
  aguardarEmVoo?: () => Promise<void>;
  /** Flush de stores/fila/socket, na ordem dada. */
  flush?: Array<() => Promise<void>>;
  exit?: (code: number) => void;
  timeoutMs?: number;
  log?: (info: string, err?: unknown) => void;
}

function comPrazo(p: Promise<unknown>, deadlineMs: number): Promise<void> {
  const restante = Math.max(0, deadlineMs - Date.now());
  let timer: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, restante);
  });
  return Promise.race([
    p.then(
      () => {},
      () => {},
    ),
    prazo,
  ]).finally(() => clearTimeout(timer));
}

/** Fecha o servidor HTTP com prazo; resolve mesmo se `close` travar. */
export function fecharServidorComPrazo(
  server: { close(cb: (err?: Error) => void): unknown },
  timeoutMs = SHUTDOWN_TIMEOUT_MS,
): Promise<void> {
  const deadlineMs = Date.now() + timeoutMs;
  return comPrazo(
    new Promise<void>((resolve) => {
      try {
        server.close(() => resolve());
      } catch {
        resolve();
      }
    }),
    deadlineMs,
  );
}

export function criarShutdown(opcoes: OpcoesShutdown): (signal?: string) => Promise<void> {
  const timeoutMs = opcoes.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const exit = opcoes.exit ?? ((code: number) => process.exit(code));
  const log = opcoes.log ?? (() => {});
  let fechando = false;

  return async (signal = 'SIGTERM'): Promise<void> => {
    if (fechando) return;
    fechando = true;
    log(`🛑 Encerrando (${signal})...`);
    const deadlineMs = Date.now() + timeoutMs;
    // Sempre reserva tempo para o flush: o resto do trabalho nunca pode
    // consumir o prazo inteiro e deixar o processo sair sem gravar.
    const flushReservadoMs = Math.min(3_000, Math.floor(timeoutMs * 0.35));
    const deadlineFlushMs = deadlineMs - flushReservadoMs;
    // fila.parar() pode aguardar execuções em voo abortadas; precisa de folga.
    const prazoPararAsyncMs = Math.min(4_000, Math.floor(timeoutMs * 0.35));
    const prazoFecharMs = Math.min(2_500, Math.floor(timeoutMs * 0.25));

    const trabalho = (async () => {
      // (a) para módulos: síncronos e assíncronos (ex.: fila.parar() aborta
      // tickets e libera requests abertos, para o server.close resolver rápido).
      for (const parar of opcoes.parar ?? []) {
        try {
          parar();
        } catch (err) {
          log('Falha ao parar módulo no shutdown.', err);
        }
      }
      for (const pararAsync of opcoes.pararAsync ?? []) {
        try {
          await comPrazo(pararAsync(), Math.min(deadlineMs, Date.now() + prazoPararAsyncMs));
        } catch (err) {
          log('Falha ao parar módulo assíncrono no shutdown.', err);
        }
      }
      // (b) fecha o servidor com prazo curto, sem consumir o orçamento do flush.
      if (opcoes.fecharServidor) {
        try {
          await comPrazo(opcoes.fecharServidor(), Math.min(deadlineMs, Date.now() + prazoFecharMs));
        } catch (err) {
          log('Falha ao fechar o servidor no shutdown.', err);
        }
      }
      // (c) drena promessas em voo só até o deadline de flush.
      if (opcoes.aguardarEmVoo) {
        try {
          await comPrazo(opcoes.aguardarEmVoo(), Math.min(deadlineMs, deadlineFlushMs));
        } catch (err) {
          log('Falha ao aguardar promessas em voo no shutdown.', err);
        }
      }
      // (d) flush com o restante (inclusive a reserva).
      for (const flush of opcoes.flush ?? []) {
        if (Date.now() >= deadlineMs) {
          log('⚠️ Prazo de encerramento esgotado antes do flush completo.');
          break;
        }
        try {
          await comPrazo(flush(), deadlineMs);
        } catch (err) {
          log('Falha no flush durante o shutdown.', err);
        }
      }
    })();

    await comPrazo(trabalho, deadlineMs);
    exit(0);
  };
}
