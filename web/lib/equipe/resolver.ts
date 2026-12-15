import { resolverIrmaosDmDe } from '../dm-conversa';
import { setResolved } from '../triage';
import { DONO, registrar } from './atribuicoes';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { canonicoGlobal } from './quem';

/**
 * "Resolvido" pelo painel do dono (`/api/triage`): grava o corte em todos os lados da conversa
 * (DM partida em telefone × LID) e solta o responsável. `iso` vazio desfaz o resolvido e não
 * mexe no responsável, mas registra a reabertura (que limpa o `resolvidoEm` da atribuição).
 * `por` é quem chamou — o dono (`@dono`, padrão) ou o login do admin que está na área do
 * dono: o histórico nunca assina como dono em nome de outra conta.
 * O corte é o que importa; falha ao registrar a atribuição só loga.
 */
export interface ResultadoResolver {
  /** Chaves efetivamente gravadas com o corte (a conversa e os irmãos de DM da mesma linha). */
  chaves: string[];
  /** O corte gravado (`iso`), ou `null` ao reabrir. */
  resolvidoEm: string | null;
}

export async function resolverConversa(slug: string, iso: string, por: string = DONO): Promise<ResultadoResolver> {
  const existentes = await slugsExistentes();
  // F9: chave-aware — irmãos DM só da MESMA linha (resolverIrmaosDmDe). Slug puro gravava o corte na principal.
  const irmaos = existentes.has(slug) ? resolverIrmaosDmDe(slug, await contatosDeIdentidade(), existentes).irmaos : [slug];
  const chaves = irmaos.includes(slug) ? irmaos : [slug, ...irmaos];
  for (const s of chaves) await setResolved(s, iso);
  try {
    await registrar((await canonicoGlobal())(slug), iso ? { tipo: 'resolver', por } : { tipo: 'reabrir', por });
  } catch (e) {
    console.error('[atribuição] não foi possível registrar a mudança de responsáveis', e);
  }
  return { chaves, resolvidoEm: iso || null };
}
