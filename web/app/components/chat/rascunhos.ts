import type { FalhaEnvio } from './falhas-envio';

export interface AnexoPendente {
  id: string;
  file: File;
  caption: string;
}

interface ReservaEnvio extends FalhaEnvio {
  anexos: AnexoPendente[];
  /** Edição posterior à falha. O texto original continua identificando o pedido. */
  campo?: string;
  mencoesDoCampo?: Map<string, string>;
}

export function mencoesDoTexto(texto: string, escolhidas: ReadonlyMap<string, string>) {
  return new Map([...escolhidas].filter(([nome]) => texto.includes(`@${nome}`)));
}

export function campoDaReserva(item: ReservaEnvio): string | undefined {
  if (item.file && (item.file.type.startsWith('audio/') || item.anexos[0]?.caption.trim())) return undefined;
  return item.campo ?? item.text;
}

export function legendaDoAnexo(tipo: string, propria: string, campo: string) {
  if (tipo === 'audio') return { legenda: '', usouCampo: false };
  const legenda = propria.trim();
  return { legenda: legenda || campo.trim(), usouCampo: !legenda && !!campo.trim() };
}

export function lerRascunho(chave: string, recuperado?: string): string {
  if (recuperado !== undefined) return recuperado;
  for (const local of ['sessionStorage', 'localStorage'] as const) {
    try {
      const texto = window[local].getItem(chave);
      if (texto !== null) return texto;
    } catch { /* armazenamento bloqueado */ }
  }
  return '';
}

export function gravarRascunho(chave: string, texto: string) {
  try {
    if (texto) window.localStorage.setItem(chave, texto);
    else window.localStorage.removeItem(chave);
  } catch {
    try {
      if (texto) window.sessionStorage.setItem(chave, texto);
      else window.sessionStorage.removeItem(chave);
      return 'aba';
    } catch {
      return 'memoria';
    }
  }
  try { window.sessionStorage.removeItem(chave); } catch { /* sem cópia na aba */ }
  return 'local';
}

export function removerRascunho(chave: string, enviado: string) {
  if (lerRascunho(chave).trim() === enviado) gravarRascunho(chave, '');
}

// O IndexedDB também preserva o File. A limpeza de A precisa terminar antes de salvar B.
const pendentes = new Map<string, Promise<unknown>>();
export function reservaEnvio(chave: string, item?: ReservaEnvio | null, removerId?: string): Promise<ReservaEnvio | undefined> {
  const anterior = pendentes.get(chave) ?? Promise.resolve();
  const tarefa = anterior.then(async () => {
    try {
      return await acessarReserva(chave, item, removerId);
    } catch (erro) {
      // Uma edição que falhou pode deixar uma versão anterior com anexos já removidos.
      if (item?.file) await acessarReserva(chave, null, item.id).catch(() => {});
      throw erro;
    }
  });
  const fim = tarefa.then(limpar, limpar);
  function limpar() {
    if (pendentes.get(chave) === fim) pendentes.delete(chave);
  }
  pendentes.set(chave, fim);
  return tarefa;
}

function acessarReserva(chave: string, item?: ReservaEnvio | null, removerId?: string): Promise<ReservaEnvio | undefined> {
  return new Promise((resolve, reject) => {
    const abertura = indexedDB.open('wac-reservas', 1);
    abertura.onupgradeneeded = () => abertura.result.createObjectStore('envios');
    abertura.onerror = () => reject(abertura.error);
    abertura.onsuccess = () => {
      const db = abertura.result;
      try {
        const tx = db.transaction('envios', item === undefined ? 'readonly' : 'readwrite');
        const store = tx.objectStore('envios');
        const leitura = item === undefined ? store.get(chave) : null;
        if (item === null && removerId) {
          // Ler e apagar na mesma transação para preservar uma tentativa nova em outra aba.
          const atual = store.get(chave);
          atual.onsuccess = () => { if (atual.result?.id === removerId) store.delete(chave); };
        } else if (item === null) store.delete(chave);
        else if (item) store.put(item, chave);
        tx.oncomplete = () => resolve(leitura?.result);
        tx.onabort = () => reject(tx.error);
      } catch (erro) {
        reject(erro);
      } finally {
        db.close();
      }
    };
  });
}
