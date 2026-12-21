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

    const trabalho = (async () => {
      for (const parar of opcoes.parar ?? []) {
        try {
          parar();
        } catch (err) {
          log('Falha ao parar módulo no shutdown.', err);
        }
      }
      if (opcoes.fecharServidor) {
        await comPrazo(opcoes.fecharServidor(), deadlineMs);
      }
      if (opcoes.aguardarEmVoo) {
        await comPrazo(opcoes.aguardarEmVoo(), deadlineMs);
      }
      for (const flush of opcoes.flush ?? []) {
        if (Date.now() >= deadlineMs) {
          log('Prazo de encerramento esgotado antes do flush completo.');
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
