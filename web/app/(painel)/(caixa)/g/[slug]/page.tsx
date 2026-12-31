import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { GroupWorkspace } from "@/app/components/GroupWorkspace";
import { atendimentoComAutor, janelaComCitacoes, leitorDaConversa } from "@/lib/autores-conversa";
import { atribuicaoDaConversaAberta, quemOlhaACaixa, resumoDaRequisicao } from "@/lib/caixa-dados";
import { contatosDaConversa } from "@/lib/contacts";
import { chaveDeConversaValida, conversaVazia } from "@/lib/conversa-vazia";
import { conversationName, readGroupRecords } from "@/lib/data";
import { autonomoDosIrmaos, fundirMensagens } from "@/lib/dm-irmaos";
import { resolverIrmaosDmDireto } from "@/lib/dm-conversa";
import { totalDaConversa } from "@/lib/equipe/conversa";
import { linhaDeChave, linhaPorId, linhasAtivas, separarChave } from "@/lib/linhas";
import { dadosDoPainel } from "@/lib/painel-cliente";
import { registroDeLinhas } from "@/lib/paths";
import { readTriage, vistoEfetivo } from "@/lib/triage";
import { lerBaseline } from "@/lib/triage-baseline";
import { estaResolvida } from "@/lib/ultimo-atendimento";

export const dynamic = "force-dynamic";

/** Título da aba com o nome da conversa ("Maria Silva · WACrew"): quem troca de aba sabe onde estava. */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  if (!chaveDeConversaValida(slug)) return { title: "Conversa" };
  try {
    const { canonico } = await resolverIrmaosDmDireto(slug);
    const g = (await resumoDaRequisicao(canonico)) ?? (await resumoDaRequisicao(slug));
    if (g?.name) return { title: g.name };
  } catch {
    /* nome indisponível: fica o título genérico abaixo */
  }
  return { title: "Conversa" };
}

export default async function GroupPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams?: Promise<{ iniciar?: string | string[] }>;
}) {
  const { slug } = await params;
  if (!chaveDeConversaValida(slug)) notFound();
  // Etapa 2: só esta conversa (e os irmãos DM dela) é lida — nada de listar todos os históricos.
  const { irmaos, canonico } = await resolverIrmaosDmDireto(slug);
  const [resSlug, resCanonico] =
    canonico === slug
      ? [await resumoDaRequisicao(slug), null]
      : await Promise.all([resumoDaRequisicao(slug), resumoDaRequisicao(canonico)]);
  // LID fundido no telefone (ou slug sumido do disco): manda pro canônico. A existência é a mesma
  // de `existentes` em listGroups: resumo direcionado presente = conversa listável.
  if (slug !== canonico && (!resSlug || resCanonico)) {
    redirect(`/g/${canonico}`);
  }
  const g = resSlug ?? resCanonico;
  // Janela como no WhatsApp: só as últimas 150 vão no HTML, o resto pagina sob demanda. Os registros
  // fundidos (irmãos telefone × LID) alimentam o painel — e os contatos direcionados dela.
  const [listas, triage, quem, baseline] = await Promise.all([
    Promise.all(irmaos.map((s) => readGroupRecords(s))),
    readTriage(),
    quemOlhaACaixa(),
    lerBaseline(),
  ]);
  const registros = fundirMensagens(listas);
  // A existência decide pelo histórico VÁLIDO fundido, não pelo resumo: JSONL vazio
  // ou só inválido não pode liberar gestão nem envio (fica aguardando o histórico).
  const vazia = !registros.length ? await conversaVazia(canonico) : undefined;
  const registro = registroDeLinhas();
  if (vazia === null) {
    const { linha, slug: local } = separarChave(slug, registro);
    if ((await searchParams)?.iniciar === "1" && /^dm-\d{8,15}$/.test(local)) {
      redirect(`/novo?modo=contato&numero=${local.slice(3)}&linha=${encodeURIComponent(linha)}`);
    }
    notFound();
  }
  const contatos = await contatosDaConversa(linhaDeChave(canonico, registro), registros);
  const [messages, total, atribuicao] = await Promise.all([
    janelaComCitacoes(irmaos, { limit: 150, contatos }),
    totalDaConversa(irmaos),
    atribuicaoDaConversaAberta(canonico, quem.eu),
  ]);
  // Conversa direta mostra o nome do contato (das mensagens recebidas), não o número.
  const groupName = vazia?.nome ?? conversationName(slug, messages.at(-1)?.group ?? slug, messages);
  const painel = await dadosDoPainel(
    { slug: canonico, nome: g?.name ?? groupName, avatarPath: g?.avatarPath ?? null, registros, irmaos },
    triage,
    { contatos },
  );
  // A atribuição mora no slug canônico (DM partida em telefone × LID é uma conversa só).
  const linhaRec = linhaPorId(linhaDeChave(canonico, registro), registro);
  const linhaInfo = linhasAtivas(registro).length > 1 && linhaRec
    ? { id: linhaRec.id, rotulo: linhaRec.rotulo, cor: linhaRec.cor, ultimos4: linhaRec.ultimos4 }
    : null;
  const [atendimento, resolvida, leitor] = await Promise.all([
    atendimentoComAutor(irmaos, triage.resolved, registros, contatos),
    estaResolvida(irmaos, triage.resolved, registros, contatos),
    leitorDaConversa(atribuicao, registros),
  ]);

  return (
    <GroupWorkspace
      key={canonico}
      slug={canonico}
      groupName={g?.name ?? groupName}
      messages={messages}
      ultimoAtendimento={atendimento}
      total={total}
      painel={painel}
      agora={Date.now()}
      leitor={leitor}
      jidReserva={g?.jid ?? vazia?.jid ?? null}
      aguardandoHistorico={vazia?.aguardando && !messages.length}
      atribuicao={atribuicao}
      linhaInfo={linhaInfo}
      resolvida={resolvida}
      lastSeenInicial={vistoEfetivo(triage.lastSeen, irmaos, baseline)}
      snoozedUntilInicial={triage.snoozedUntil[canonico] ?? triage.snoozedUntil[slug] ?? null}
      autonomoInicial={autonomoDosIrmaos(triage.autonomo, irmaos)}
    />
  );
}
