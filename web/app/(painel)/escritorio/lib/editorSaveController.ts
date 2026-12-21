import {
  corpoSalvarLayout,
  type EscritorioTema,
  urlLayoutEscritorio,
} from '@/lib/escritorio-tema-cliente';
import type { OfficeLayout } from '../office/types';

/** Debounce de gravação do layout do editor com flush/cancel explícitos. */
export interface EditorSaveController<T> {
  /** Agenda a gravação (substitui o agendamento anterior). */
  agendar(item: T): void;
  /** Grava imediatamente o item pendente (se houver) e cancela o timer. */
  flush(): void;
  /** Descarta o item pendente sem gravar e cancela o timer. */
  cancelar(): void;
  pendente(): boolean;
}

export function criarEditorSaveController<T>(
  salvar: (item: T) => void,
  debounceMs: number,
  timerRef?: { current: ReturnType<typeof setTimeout> | null },
): EditorSaveController<T> {
  let ultimo: T | null = null;

  const limpar = () => {
    if (timerRef?.current != null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  return {
    agendar(item: T) {
      limpar();
      ultimo = item;
      timerRef!.current = setTimeout(() => {
        timerRef!.current = null;
        const pendente = ultimo;
        ultimo = null;
        if (pendente !== null) salvar(pendente);
      }, debounceMs);
    },
    flush() {
      if (!timerRef?.current) return;
      limpar();
      const pendente = ultimo;
      ultimo = null;
      if (pendente !== null) salvar(pendente);
    },
    cancelar() {
      limpar();
      ultimo = null;
    },
    pendente() {
      return timerRef?.current != null;
    },
  };
}

export interface RestaurarMapaPadraoDeps {
  tema: EscritorioTema;
  /** Cancela timer pendente e descarta a sessão do editor (undo/redo/seleção). */
  descartarSessao: () => void;
  temaAtual: () => EscritorioTema;
  reloadLayout: (layout: OfficeLayout) => Promise<void>;
  fetchImpl?: typeof fetch;
}

/**
 * Restaura o mapa padrão no servidor: cancela qualquer gravação pendente (senão o
 * timer de 500ms regravaria o layout antigo em cima do reset), descarta a sessão do
 * editor e recarrega o layout devolvido pelo servidor.
 */
export async function restaurarMapaPadrao(deps: RestaurarMapaPadraoDeps): Promise<boolean> {
  const { tema, descartarSessao, temaAtual, reloadLayout } = deps;
  const fetchImpl = deps.fetchImpl ?? fetch;
  descartarSessao();
  try {
    const res = await fetchImpl(urlLayoutEscritorio(tema), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(corpoSalvarLayout(tema, { reset: true })),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { layout?: OfficeLayout; tema?: string };
    if (temaAtual() !== tema) return false;
    if (data.layout) await reloadLayout(data.layout);
    return true;
  } catch {
    return false;
  }
}
