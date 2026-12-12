import { canonicoGlobal } from './quem';

/**
 * PONTO ÚNICO da chave canônica de conversa nas rotas de atendimento.
 * Hoje é o slug canônico global (`canonicoGlobal`: DM partida telefone×LID
 * resolve para um slug só). Quando a frente multi-linha (L5) criar
 * `web/lib/linhas.ts`, a migração troca só esta função por
 * `chaveDe(linha, canonico...)` — nenhum chamador muda.
 */
export async function chaveCanonicoDaConversa(slug: string): Promise<string> {
  return (await canonicoGlobal())(slug);
}
