import { NextResponse } from 'next/server';
import { slugValido } from '@/lib/api-v1';
import { obterContatoCrm } from '@/lib/contatos-crm';
import { dsGroupMessages, dsListGroups } from '@/lib/data-source';
import { resolverIrmaosDm } from '@/lib/dm-conversa';
import { fundirMensagens } from '@/lib/dm-irmaos';
import { atendenteDoPedido, ErroHttp, exigirChat, respostaDeErro } from '@/lib/equipe/acesso';
import { lerAtribuicoes, type Atribuicoes } from '@/lib/equipe/atribuicoes';
import { chaveCanonicoDaConversa } from '@/lib/equipe/chave-conversa';
import { lerDepartamentos } from '@/lib/equipe/departamentos';
import { slugsExistentes } from '@/lib/equipe/identidade';
import { quemAtendeDoPedido } from '@/lib/equipe/quem';
import {
  montarResumoPassagem,
  ultimaPerguntaSemResposta,
  type VeiculoPassagem,
} from '@/lib/equipe/resumo-passagem';
import { juntarHistoricosResumos, lerResumos, type ResumoConversa } from '@/lib/resumo-conversa';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Veículo para o rascunho: estruturado da ficha (F1) ou o texto livre legado. */
async function veiculoDaConversa(ids: string[]): Promise<string | VeiculoPassagem | null> {
  for (const id of ids) {
    const contato = await obterContatoCrm(id).catch(() => null);
    if (!contato) continue;
    const cru = contato as unknown as {
      veiculos?: Array<VeiculoPassagem & { principal?: boolean }>;
      camposCustom?: Record<string, string>;
    };
    const lista = Array.isArray(cru.veiculos) ? cru.veiculos : [];
    const principal = lista.find((v) => v?.principal) ?? lista[0];
    if (principal) return principal;
    const legado = cru.camposCustom?.veiculo?.trim();
    if (legado) return legado;
  }
  return null;
}

/**
 * Rascunho da passagem para pré-preencher o campo de delegação (F8): etiquetas,
 * veículo, último resumo salvo e a pergunta do cliente ainda sem resposta.
 * Sem IA nesta fase e sem bloquear nada: fonte que falhar só encurta o texto.
 */
export async function GET(req: Request) {
  try {
    const quem = await quemAtendeDoPedido();
    const slug = new URL(req.url).searchParams.get('slug')?.trim() ?? '';
    if (!slugValido(slug)) throw new ErroHttp(400, 'slug inválido');
    const existentes = await slugsExistentes();
    if (!existentes.has(slug)) throw new ErroHttp(404, 'não encontrado');
    if (quem.papel === 'atendente') exigirChat(await atendenteDoPedido(), slug);

    const [irmaosDm, chave] = await Promise.all([
      resolverIrmaosDm(slug).catch(() => ({ irmaos: [slug], canonico: slug })),
      chaveCanonicoDaConversa(slug).catch(() => slug),
    ]);
    const irmaos = irmaosDm.irmaos.length ? irmaosDm.irmaos : [slug];

    const [listas, grupos, todosResumos, atribuicoes, deptos, veiculo] = await Promise.all([
      Promise.all(irmaos.map((s) => dsGroupMessages(s).catch(() => []))),
      dsListGroups().catch(() => []),
      lerResumos().catch((): Record<string, ResumoConversa> => ({})),
      lerAtribuicoes().catch((): Atribuicoes => ({})),
      lerDepartamentos().catch(() => []),
      veiculoDaConversa([slug, chave, ...irmaos]).catch(() => null),
    ]);

    const mensagens = irmaos.length === 1 ? (listas[0] ?? []) : fundirMensagens(listas);
    const pendente = ultimaPerguntaSemResposta(mensagens.slice(-60));
    const historico = juntarHistoricosResumos(irmaos.map((s) => todosResumos[s] ?? null));
    const ultimoResumo = historico[0]?.texto ?? null;
    const resumoGrupo = grupos.find((g) => irmaos.includes(g.slug));
    const etiquetas = resumoGrupo?.etiquetas ?? [];
    const departamentoId = atribuicoes[chave]?.departamento ?? null;
    const departamentoNome = departamentoId
      ? (deptos.find((d) => d.id === departamentoId)?.nome ?? null)
      : null;

    const sugestao = montarResumoPassagem({
      conversa: { etiquetas },
      veiculo,
      ultimoResumo,
      departamentoAtual: departamentoNome,
      pendente,
    });

    return NextResponse.json({ ok: true, slug, sugestao, pendente, ultimoResumo, etiquetas, departamentoNome });
  } catch (e) {
    return respostaDeErro(e);
  }
}
