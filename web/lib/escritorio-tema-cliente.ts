export type EscritorioTema = 'saas' | 'autocenter';

export const CHAVE_TEMA_ESCRITORIO = 'escritorio_tema';

export function normalizarTemaCliente(raw: unknown): EscritorioTema {
  return raw === 'autocenter' ? 'autocenter' : 'saas';
}

export function lerTemaArmazenado(
  storage: { getItem(key: string): string | null } | null | undefined,
): EscritorioTema {
  if (!storage) return 'saas';
  try {
    return normalizarTemaCliente(storage.getItem(CHAVE_TEMA_ESCRITORIO));
  } catch {
    return 'saas';
  }
}

export function urlLayoutEscritorio(tema: EscritorioTema): string {
  return `/api/escritorio/layout?tema=${normalizarTemaCliente(tema)}`;
}

/** Corpo de POST do layout. Autocenter nunca carrega `seats` (assentos SaaS). */
export function corpoSalvarLayout(
  tema: EscritorioTema,
  body: { layout?: unknown; seats?: unknown; reset?: boolean },
): { tema: EscritorioTema; layout?: unknown; seats?: unknown; reset?: boolean } {
  const temaOk = normalizarTemaCliente(tema);
  if (body.reset) return { tema: temaOk, reset: true };
  const out: { tema: EscritorioTema; layout?: unknown; seats?: unknown } = { tema: temaOk };
  if (body.layout && typeof body.layout === 'object') out.layout = body.layout;
  if (temaOk === 'saas' && body.seats && typeof body.seats === 'object') out.seats = body.seats;
  return out;
}
