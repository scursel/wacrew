export type EscritorioTema = 'autocenter';

export const CHAVE_TEMA_ESCRITORIO = 'escritorio_tema';

export function normalizarTemaCliente(_raw?: unknown): EscritorioTema {
  return 'autocenter';
}

export function lerTemaArmazenado(
  _storage?: { getItem(key: string): string | null } | null | undefined,
): EscritorioTema {
  return 'autocenter';
}

export function urlLayoutEscritorio(_tema: EscritorioTema = 'autocenter'): string {
  return '/api/escritorio/layout?tema=autocenter';
}

/** Corpo de POST do layout Autocenter (sem `seats` SaaS). */
export function corpoSalvarLayout(
  _tema: EscritorioTema,
  body: { layout?: unknown; seats?: unknown; reset?: boolean },
): { tema: EscritorioTema; layout?: unknown; reset?: boolean } {
  if (body.reset) return { tema: 'autocenter', reset: true };
  const out: { tema: EscritorioTema; layout?: unknown } = { tema: 'autocenter' };
  if (body.layout && typeof body.layout === 'object') out.layout = body.layout;
  return out;
}
