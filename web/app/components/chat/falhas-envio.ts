export interface FalhaEnvio {
  id: string;
  text: string;
  quotedId?: string;
  mentions?: string[];
  error: string;
  arquivo?: string;
  file?: File;
}

export function erroDeEnvio(erro: unknown): string {
  return erro instanceof Error && !(erro instanceof TypeError) && erro.message
    ? erro.message
    : 'Não foi possível confirmar o envio. Confira a conversa antes de tentar de novo.';
}

/**
 * Identidade imutável da conta para as chaves do navegador. A versão da conta
 * (relógio na criação, nunca repetido — ver versaoInicial em equipe/admin.ts)
 * impede que um login apagado e recriado recupere rascunhos e falhas do anterior.
 */
export function identidadeConta(eu: string, donoLogin?: string | null, versao?: number | null): string {
  if (eu === '@dono') return `@dono:${donoLogin ?? ''}`;
  return versao != null ? `${eu}@${versao}` : eu;
}

export function chaveConversa(eu: string, slug: string, donoLogin?: string | null, versao?: number | null): string {
  return `${encodeURIComponent(identidadeConta(eu, donoLogin, versao))}:${slug}`;
}

function valida(f: FalhaEnvio): boolean {
  return Boolean(
    f &&
      typeof f.id === 'string' &&
      f.id &&
      typeof f.text === 'string' &&
      typeof f.error === 'string' &&
      f.file === undefined &&
      (f.arquivo === undefined
        ? f.text.trim()
        : typeof f.arquivo === 'string' && f.arquivo.trim()) &&
      (f.quotedId === undefined || typeof f.quotedId === 'string') &&
      (f.mentions === undefined ||
        (Array.isArray(f.mentions) && f.mentions.every((m) => typeof m === 'string'))),
  );
}

export function incluirFalha(lista: FalhaEnvio[], item: FalhaEnvio): FalhaEnvio[] {
  const outras = lista.filter(
    (f) =>
      f.id !== item.id &&
      // Nome igual não prova que é o mesmo arquivo (foto.jpg do celular).
      (Boolean(f.arquivo || item.arquivo) ||
        f.text !== item.text ||
        f.quotedId !== item.quotedId ||
        JSON.stringify(f.mentions ?? []) !== JSON.stringify(item.mentions ?? [])),
  );
  return [...outras, item];
}

export function lerFalhas(chave: string): FalhaEnvio[] {
  try {
    const lista = JSON.parse(window.localStorage.getItem(chave) ?? '[]');
    return Array.isArray(lista) ? lista.filter(valida).reduce(incluirFalha, []) : [];
  } catch {
    return [];
  }
}

export function gravarFalhas(chave: string, lista: FalhaEnvio[]) {
  try {
    if (!lista.length) window.localStorage.removeItem(chave);
    else
      window.localStorage.setItem(
        chave,
        JSON.stringify(lista, ['id', 'text', 'quotedId', 'mentions', 'error', 'arquivo']),
      );
    return true;
  } catch {
    return false;
  }
}
