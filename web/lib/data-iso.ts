/**
 * Valida uma data ISO vinda de tool (ex.: `desde`, `ate`) e normaliza pra UTC.
 * Devolve null quando não é uma data ISO válida ("ontem", "2026-13-01", "").
 *
 * Comparar string com timestamp UTC só funciona se ambos estiverem em UTC no
 * mesmo formato; por isso o valor de entrada sempre passa por aqui antes.
 */
const ISO_RE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i;

export function dataIsoUtc(valor: string): string | null {
  const s = valor.trim();
  if (!ISO_RE.test(s)) return null;
  // Date.parse rola "2026-02-30" pra março; confere se o dia existe de verdade.
  const [y, m, d] = s.slice(0, 10).split("-").map(Number);
  const cal = new Date(Date.UTC(y, m - 1, d));
  if (cal.getUTCFullYear() !== y || cal.getUTCMonth() !== m - 1 || cal.getUTCDate() !== d) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) return null;
  return new Date(t).toISOString();
}
