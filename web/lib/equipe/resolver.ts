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
export async function resolverConversa(slug: string, iso: string, por: string = DONO): Promise<void> {
  const existentes = await slugsExistentes();
  // F9: chave-aware — irmãos DM só da MESMA linha (resolverIrmaosDmDe). Slug puro gravava o corte na principal.
  const irmaos = existentes.has(slug) ? resolverIrmaosDmDe(slug, await contatosDeIdentidade(), existentes).irmaos : [slug];
  for (const s of irmaos.includes(slug) ? irmaos : [slug, ...irmaos]) await setResolved(s, iso);
  try {
    await registrar((await canonicoGlobal())(slug), iso ? { tipo: 'resolver', por } : { tipo: 'reabrir', por });
  } catch (e) {
    console.error('[atribuição] não foi possível registrar a mudança de responsáveis', e);
  }
}
