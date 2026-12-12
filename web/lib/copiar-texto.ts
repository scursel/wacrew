/** Resultado de copiar um texto para a área de transferência. */
export type ResultadoCopia = "copiado" | "sem-clipboard" | "recusado";

/** Subconjunto da Clipboard API usado aqui (`navigator.clipboard`). */
export type ClipboardLike = { writeText(texto: string): Promise<void> } | null | undefined;

/**
 * Copia o texto e diz o que aconteceu. Fora de origem segura (http sem TLS, IP da LAN)
 * `navigator.clipboard` não existe: isso vira "sem-clipboard", em vez de falhar calado.
 */
export async function copiarTexto(texto: string, clipboard: ClipboardLike): Promise<ResultadoCopia> {
  if (!clipboard?.writeText) return "sem-clipboard";
  try {
    await clipboard.writeText(texto);
    return "copiado";
  } catch {
    return "recusado";
  }
}

/** Quanto tempo o feedback fica visível: confirmação curta, aviso de falha mais longo para dar para ler. */
export function duracaoAvisoMs(r: ResultadoCopia): number {
  return r === "copiado" ? 2000 : 5000;
}

/** Texto mostrado no balão para cada resultado. */
export function textoCopia(r: ResultadoCopia): string {
  if (r === "copiado") return "Copiado";
  if (r === "sem-clipboard") return "Não copiou: sem https neste endereço. Selecione o texto.";
  return "Não copiou: o navegador recusou. Selecione o texto.";
}
