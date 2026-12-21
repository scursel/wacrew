/**
 * Regras puras dos itens 31 e 33 do plano (ficha/CRM, perfil, métricas,
 * relatório, "Ignorar sinal" atômico): a tela decide, mas a regra fica aqui
 * para ser testada sem navegador.
 */

/** Corpo do POST de veículos: só os campos editados (nome/telefone nunca sobrescrevem o contato). */
export function payloadVeiculosContato(slug: string, veiculos: unknown): { id: string; veiculos: unknown } {
  return { id: slug, veiculos };
}

/** Corpo do POST da ficha: só os campos editados — nome/telefone ficam como estão no CRM. */
export function payloadFichaContato(
  slug: string,
  campos: { email: string; empresa: string; notas: string },
): { id: string; email: string; empresa: string; notas: string } {
  return { id: slug, email: campos.email, empresa: campos.empresa, notas: campos.notas };
}

export function metricasValidas(m: unknown): boolean {
  return Boolean(m && typeof m === "object" && Array.isArray((m as { ranking?: unknown }).ranking));
}

export function relatorioEquipeValido(d: unknown): boolean {
  const r = d as { agentes?: unknown; csat?: unknown } | null;
  return Boolean(r && typeof r === "object" && Array.isArray(r.agentes) && r.csat && typeof r.csat === "object");
}

/** Tira um sinal da lista só se ainda estiver lá (duplo clique não conta duas remoções). */
export function removerSinal<T extends { chave: string }>(lista: T[], chave: string): { lista: T[]; removido: boolean } {
  const removido = lista.some((item) => item.chave === chave);
  return { lista: removido ? lista.filter((item) => item.chave !== chave) : lista, removido };
}

/** Devolve um sinal que falhou ao ignorar sem duplicar nem atropelar quem já foi resolvido no meio. */
export function restaurarSinal<T extends { chave: string }>(lista: T[], item: T): T[] {
  return lista.some((i) => i.chave === item.chave) ? lista : [item, ...lista];
}
