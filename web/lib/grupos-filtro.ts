import { casaBusca } from "./busca";

/**
 * Filtro do `listar_grupos`. A conta pode ter milhares de chats, e devolver
 * todos com uma dúzia de campos estoura o contexto de quem chama. Aqui: busca
 * por nome ou slug (sem acento, sem caixa) e teto com aviso de truncado, no
 * mesmo formato do `filtrarContatos`.
 */

export interface GrupoFiltravel {
  slug: string;
  name: string;
}

export interface GruposFiltrados<T extends GrupoFiltravel> {
  /** Quantos chats casaram com a busca (antes do teto). */
  total: number;
  mostrados: T[];
  truncado: boolean;
}

const LIMITE_PADRAO = 100;
const LIMITE_MAX = 500;

export function filtrarGrupos<T extends GrupoFiltravel>(
  grupos: T[],
  busca?: string,
  limite: number = LIMITE_PADRAO,
): GruposFiltrados<T> {
  const termo = busca?.trim();
  const filtrados = termo ? grupos.filter((g) => casaBusca([g.name, g.slug], termo)) : grupos;
  const teto = Math.min(LIMITE_MAX, Math.max(1, limite));
  return {
    total: filtrados.length,
    mostrados: filtrados.slice(0, teto),
    truncado: filtrados.length > teto,
  };
}
