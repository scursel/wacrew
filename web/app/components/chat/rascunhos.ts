import type { FalhaEnvio } from './falhas-envio';

export interface AnexoPendente {
  id: string;
  file: File;
  caption: string;
}

interface ReservaEnvio extends FalhaEnvio {
  anexos: AnexoPendente[];
}

export function lerRascunho(chave: string): string {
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
      window.sessionStorage.setItem(chave, texto);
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

// Só para falhas que não couberam no localStorage. O IndexedDB também preserva o File.
export function reservaEnvio(chave: string, item?: ReservaEnvio | null): Promise<ReservaEnvio | undefined> {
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
        if (item === null) store.delete(chave);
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
