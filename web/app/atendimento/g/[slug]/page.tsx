import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { GroupWorkspace } from "@/app/components/GroupWorkspace";
import { atendimentoComAutor, janelaComCitacoes, leitorDaConversa } from "@/lib/autores-conversa";
import { atribuicaoDaConversaAberta, resumoDoAtendente } from "@/lib/caixa-dados";
import { contatosDaConversa } from "@/lib/contacts";
import { chaveDeConversaValida, conversaVazia } from "@/lib/conversa-vazia";
import { conversationName, readGroupRecords } from "@/lib/data";
import { fundirMensagens } from "@/lib/dm-irmaos";
import { irmaosLiberados, podeAbrirChat } from "@/lib/equipe/acesso";
import { totalDaConversa } from "@/lib/equipe/conversa";
import { paginaDoAtendente } from "@/lib/equipe/pagina";
import { linhaDeChave, linhaPorId, linhasAtivas } from "@/lib/linhas";
import { dadosDoPainel } from "@/lib/painel-cliente";
import { registroDeLinhas } from "@/lib/paths";
import { readTriage } from "@/lib/triage";
import { estaResolvida } from "@/lib/ultimo-atendimento";

export const dynamic = "force-dynamic";

/**
 * Título da aba com o nome da conversa — só para quem tem acesso a ela.
 * Sem acesso (ou página inexistente), o título fica genérico: o nome do
 * cliente nunca vaza na aba de quem não pode abrir a conversa.
 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await paginaDoAtendente();
  if (!p || !p.a.chats.has(slug) || !chaveDeConversaValida(slug)) return { title: "Conversa" };
  const canonico = p.canonicoDe(slug);
  const item = (await resumoDoAtendente(canonico, p.a.usuario.login)) ?? (await resumoDoAtendente(slug, p.a.usuario.login));
  return { title: item?.name ?? "Conversa" };
}

/** Conversa da equipe: o painel do cliente mostra só pessoas e mídia (sem notas, contrato nem copiloto). */
export default async function AtendimentoChat({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await paginaDoAtendente();
  // Acesso validado ANTES de ler qualquer dado da conversa (etapa 2/O5): sem o chat liberado, nem o nome sai.
  if (!p || !chaveDeConversaValida(slug) || !(await podeAbrirChat(p.a, slug))) notFound();
  const irmaos = await irmaosLiberados(p.a, slug);
  const canonico = p.canonicoDe(slug);
  const [listas, triage, itemRes] = await Promise.all([
    Promise.all(irmaos.map((s) => readGroupRecords(s))),
    readTriage(),
    resumoDoAtendente(canonico, p.a.usuario.login),
  ]);
  const item = itemRes ?? (await resumoDoAtendente(slug, p.a.usuario.login));
  const registros = fundirMensagens(listas);
  // A existência decide pelo histórico VÁLIDO fundido, não pelo resumo: JSONL vazio
  // ou só inválido não pode liberar gestão nem envio (fica aguardando o histórico).
  const vazia = !registros.length ? await conversaVazia(canonico) : undefined;
  if (vazia === null) notFound();
  const registro = registroDeLinhas();
  const contatos = await contatosDaConversa(linhaDeChave(canonico, registro), registros);
  const [messages, total, atribuicao] = await Promise.all([
    janelaComCitacoes(irmaos, { limit: 150, contatos }),
    totalDaConversa(irmaos),
    atribuicaoDaConversaAberta(canonico, p.a.usuario.login),
  ]);
  const fallback = conversationName(slug, messages.at(-1)?.group ?? slug, messages);
  const linhaRec = linhaPorId(linhaDeChave(canonico, registro), registro);
  const linhaInfo = linhasAtivas(registro).length > 1 && linhaRec
    ? { id: linhaRec.id, rotulo: linhaRec.rotulo, cor: linhaRec.cor, ultimos4: linhaRec.ultimos4 }
    : null;
  const groupName = item?.name ?? vazia?.nome ?? fallback;
  const painel = await dadosDoPainel(
    { slug, nome: groupName, avatarPath: item?.avatarPath ?? null, registros },
    null,
    { contatos },
  );
  const [atendimento, resolvida, leitor] = await Promise.all([
    atendimentoComAutor(irmaos, triage.resolved, registros, contatos),
    estaResolvida(irmaos, undefined, registros, contatos),
    leitorDaConversa(atribuicao, registros),
  ]);
  return (
    <GroupWorkspace
      key={slug}
      slug={slug}
      groupName={groupName}
      messages={messages}
      ultimoAtendimento={atendimento}
      total={total}
      painel={painel}
      agora={Date.now()}
      leitor={leitor}
      aguardandoHistorico={vazia?.aguardando && !messages.length}
      atribuicao={atribuicao}
      resolvida={resolvida}
      copilotoLiberado={Boolean(p.a.usuario.copilotoLiberado)}
      autonomoInicial={irmaos.some((s) => Boolean(triage.autonomo[s]))}
      linhaInfo={linhaInfo}
    />
  );
}
