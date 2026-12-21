/**
 * Duas URLs apontam para o mesmo servidor (protocolo, host e porta)? Caminho não
 * conta. URL que não parseia nunca é "a mesma": na dúvida, trata como servidor novo.
 * Sem dependência de Node: a tela de modelos usa a mesma regra que o servidor.
 */
export function mesmaOrigem(a: string, b: string): boolean {
  try {
    return new URL(a.trim()).origin === new URL(b.trim()).origin;
  } catch {
    return false;
  }
}
