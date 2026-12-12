/**
 * Placas brasileiras (antiga e Mercosul): normalizar, validar, formatar e
 * achar uma placa dentro de texto livre (busca e migração do campo legado).
 * Puro e sem `node:*` — serve ao servidor e ao navegador.
 */

/** Só letras e dígitos, em maiúsculas: `abc-1d23` → `ABC1D23`. */
export function normalizarPlaca(texto: string): string {
  return texto.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
}

const ANTIGA = /^[A-Z]{3}[0-9]{4}$/;
/** Mercosul: a 5ª posição é letra; um dígito aí é tolerado (placa antiga de transição). */
const MERCOSUL = /^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$/;

export function placaValida(texto: string): boolean {
  const p = normalizarPlaca(texto);
  return ANTIGA.test(p) || MERCOSUL.test(p);
}

/** Antiga com hífen (`ABC-1234`); Mercosul sem (`ABC1D23`). Sem placa válida, devolve como veio (já normalizada). */
export function formatarPlaca(texto: string): string {
  const p = normalizarPlaca(texto);
  if (!placaValida(p)) return p;
  // Antiga tem dígito na 5ª posição de forma inequívoca quando as 4 últimas são dígitos
  // e a 5ª também é; Mercosul com letra na 5ª vai sem hífen.
  if (/^[A-Z]{3}[0-9]{4}$/.test(p)) return `${p.slice(0, 3)}-${p.slice(3)}`;
  return p;
}

const CANDIDATA =
  /[A-Za-z]{3}-[0-9]{4}|[A-Za-z]{3}[0-9][A-Za-z0-9][0-9]{2}|[A-Za-z]{3}[0-9]{4}/;

/**
 * Acha uma placa dentro de texto livre ("Civic 2021 · ABC-1234") e devolve
 * normalizada; sem placa no texto, string vazia.
 */
export function parecePlaca(texto: string): string {
  const m = CANDIDATA.exec(texto);
  if (!m) return '';
  const p = normalizarPlaca(m[0]);
  return placaValida(p) ? p : '';
}

/** Medida de pneu no formato frouxo de balcão: `205/55 R16`, `195/65 R15 91H`. */
export function medidaPneuPareceValida(medida: string): boolean {
  return /^\d{3}\/\d{2}\s*R\s?\d{1,2}.*$/.test(medida.trim());
}
