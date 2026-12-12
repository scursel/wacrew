/**
 * Preferência de movimento reduzido do sistema (`prefers-reduced-motion`).
 * Puro e sem dependência de React: fora do browser (SSR, testes) vale "sem redução".
 */

/** true quando o usuário pediu movimento reduzido no sistema operacional. */
export function reduzirMovimento(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Comportamento de `scrollTo`/`scrollIntoView`: "instant" com movimento reduzido, "smooth" no resto. */
export function comportamentoDeRolagem(): "instant" | "smooth" {
  return reduzirMovimento() ? "instant" : "smooth";
}
