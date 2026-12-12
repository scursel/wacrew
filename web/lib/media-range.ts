export function parseRange(
  header: string,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | 'ignore' {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  // Sintaxe que não entendemos (multi-range, outra unidade, lixo): a RFC manda
  // ignorar o Range e servir o arquivo inteiro (200), não recusar com 416.
  if (!match) return 'ignore';
  if (size === 0) return 'unsatisfiable';

  const first = match[1] ?? '';
  const last = match[2] ?? '';
  if (!first) {
    const suffix = Number(last);
    if (!last || suffix === 0) return 'unsatisfiable';
    return { start: Math.max(size - suffix, 0), end: size - 1 };
  }

  const start = Number(first);
  if (start >= size) return 'unsatisfiable';
  const end = last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) return 'unsatisfiable';
  return { start, end };
}
