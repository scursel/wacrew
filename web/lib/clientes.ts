import { atividadeDiaria } from './clientes-tabela';
import { atribuicaoDaConversa, contextoAtribuicao } from './caixa-dados';
import { type Role, buildContacts, numberFromJid, roleOf } from './contacts';
import { ehDoCliente, montarDashboard } from './dashboard';
import { type GroupSummary, chaveDoGrupo, listGroups, readGroupRecords } from './data';
import { lerUsuarios } from './equipe/usuarios';
import { canonicoGlobal } from './equipe/quem';
import { type GroupVerdict, evaluateGroup } from './inbox';
import { nivelSlaDaEspera } from './aparencia';
import { type CandidatoVisao, JANELA_MS, dispararClassificacao } from './orcamento-visao';
import { fundirMensagens } from './dm-irmaos';
import { resolverIrmaosDmDe } from './dm-conversa';
import { lerContatosCrm } from './contatos-crm';
import { lerExpedienteWeb } from './expediente-web';
import { lerOS, previsaoAtrasada, type EstadoOS } from './os';
import { lerOrcamentos, precisaVisao, resumirOrcamentos } from './orcamentos';
import { formatarPlaca } from './placa';
import { veiculoPrincipal, veiculosEfetivos } from './veiculos';
import { type NivelSla, type SlaBand, type SlaInfo, aguardandoValido, buildSlaInfo, relativeLabel } from './sla';
import { linhaPorId, linhasAtivas } from './linhas';
import { registroDeLinhas } from './paths';
import { readTriage, temMensagemNova, vistoEfetivo } from './triage';
import { lerBaseline } from './triage-baseline';
import { ordenarCards, type Ordenavel } from './clientes-ordem';

export { ordenarCards, type Ordenavel };

/** Card da visão CRM (/clientes): um chat monitorado com seu estado de conversa. */
export interface ClienteCard {
  /** Chave completa da conversa (multi-linha). */
  slug: string;
  linha?: string;
  linhaRotulo?: string | null;
  linhaCor?: string | null;
  /** Telefone canônico da DM (resolve LID→telefone quando o sidecar conhece); null fora de DM. */
  telefoneCanonico?: string | null;
  nome: string;
  tipo: 'grupo' | 'dm';
  avatarPath: string | null;
  /** Prévia da última mensagem, já formatada ("Fulano: texto" / "Você: [áudio]"). */
  ultimaPreview: string | null;
  ultimaTimestamp: string | null;
  /** Rótulo relativo da última atividade: "há 5min", "há 2 dias". */
  atividadeLabel: string | null;
  mensagens: number;
  /** Primeira linha das notas de triagem (mini-CRM), se houver. */
  nota: string | null;
  silenciado: boolean;
  /** Mensagens de terceiros desde a última visita (badge de conversa nova). */
  naoLidas: number;
  /** true se o WhatsApp conhece atividade mais nova que a última msg local. */
  desatualizado: boolean;
  /** Etiquetas do chat, definidas pelo operador ou pela IA. */
  etiquetas: string[];
  /** true se a última palavra é do cliente (sem resposta sua depois). */
  aguardando: boolean;
  waitingMs: number;
  /** Mensagem nova desde o visto efetivo (irmãos + baseline). */
  temMsgNova?: boolean;
  /** ISO da última fala do cliente na espera; a régua de "parada" (>7 dias) mede por ele. */
  ultimaEsperaEm?: string | null;
  band: SlaBand | null;
  /** Rótulo do tempo de espera ("há 26h") quando aguardando. */
  waitingLabel: string | null;
  /** Nível do SLA de 1ª resposta do departamento da conversa (a mesma avaliação da Caixa e do Hoje); null sem meta ou sem espera. */
  slaNivel?: NivelSla | null;
  /** Orçamentos que a conta mandou (texto, PDF, foto lida pela IA ou marcação manual). */
  orcamentos: number;
  ultimoOrcamento: string | null;
  /** Resumo do veículo principal ("ABC1D23 · Civic 2021"); null sem ficha de veículo. */
  veiculo: string | null;
  /** Etapa atual da OS-lite (Feature 5); null sem OS aberta. */
  osEtapa?: string | null;
  osPrevisaoEm?: string | null;
  /** Previsão vencida derivada (vermelho no quadro). */
  osAtrasada?: boolean;
}

/** O que a tabela de clientes mostra além da conversa: atividade e equipe. */
export interface AtividadeDoChat {
  /** Mensagens do cliente por dia de Brasília nos últimos 30 dias, do mais antigo para hoje. */
  atividade30d: number[];
  /** Mensagens do cliente em 30 dias, a mesma conta do painel. */
  msgsCliente30d: number;
  /** Quem da equipe tem o chat liberado (nome, ou o login quando não há nome). */
  equipe: string[];
}

export type ClienteLinha = ClienteCard & AtividadeDoChat;

const NOTA_MAX = 80;
const MS_7D = 7 * 24 * 60 * 60 * 1000;

/**
 * Rótulo de tempo pro card: relativo enquanto comunica urgência (até 7 dias),
 * data absoluta dd/mm/aa quando é histórico — "há 27 dias" não informa nada.
 */
export function rotuloTempo(iso: string | null, agoraMs: number): string | null {
  if (!iso) return null;
  const ts = new Date(iso).getTime();
  const delta = Math.max(0, agoraMs - ts);
  if (delta <= MS_7D) return relativeLabel(delta);
  const d = new Date(ts);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const aa = String(d.getUTCFullYear() % 100).padStart(2, '0');
  return `${dd}/${mm}/${aa}`;
}

/** Primeira linha não vazia de uma nota, truncada; null se não sobra nada. */
export function primeiraLinha(nota: string | undefined, max = NOTA_MAX): string | null {
  if (!nota) return null;
  const linha = nota
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!linha) return null;
  return linha.length > max ? `${linha.slice(0, max - 1)}…` : linha;
}

/** DMs usam slug `dm-<id>`; qualquer outro diretório é grupo. */
export function tipoDoSlug(slug: string): 'grupo' | 'dm' {
  return slug.startsWith('dm-') ? 'dm' : 'grupo';
}

/**
 * Espera do cliente com a régua da Caixa: o chat pede atenção (cliente esperando ou
 * menção), não foi resolvido na Caixa depois da mensagem-gatilho e a espera não é
 * histórico morto. null = em dia. A validade usa a última mensagem (timestamp), não
 * o início da espera — conversa parada > 30d que volta a escrever reativa.
 */
export function esperaDoChat(
  verdict: Pick<GroupVerdict, 'reason' | 'waitingSince' | 'timestamp'> | null,
  resolvidoEm: string | undefined,
  agoraMs: number,
): SlaInfo | null {
  if (!verdict || (verdict.reason !== 'client-waiting' && verdict.reason !== 'mentioned')) return null;
  if (resolvidoEm && resolvidoEm >= verdict.timestamp) return null;
  const sla = buildSlaInfo(verdict.waitingSince, agoraMs);
  const ultimaMsgMs = Math.max(0, agoraMs - new Date(verdict.timestamp).getTime());
  return aguardandoValido(ultimaMsgMs) ? sla : null;
}

/**
 * Atividade e equipe de um chat. A conta de mensagens do cliente em 30 dias é
 * a mesma do painel, para as duas telas dizerem o mesmo. A atividade conta só
 * o que o cliente mandou (sem a equipe).
 */
export function atividadeDoChat(
  chat: { slug: string; nome: string; mensagens: ReadonlyArray<{ timestamp: string; fromMe?: boolean; papel?: Role }> },
  equipe: ReadonlyArray<{ login: string; nome: string; ativo: boolean; chats: string[] }>,
  agoraMs: number,
): AtividadeDoChat {
  const atividade30d = atividadeDiaria(chat.mensagens.filter(ehDoCliente), agoraMs);
  const [linha] = montarDashboard(
    [
      {
        slug: chat.slug,
        nome: chat.nome,
        mensagens: chat.mensagens.map((m) => ({ timestamp: m.timestamp, fromMe: Boolean(m.fromMe), papel: m.papel })),
      },
    ],
    agoraMs,
  ).linhas;
  return {
    atividade30d,
    msgsCliente30d: linha?.msgsCliente30d ?? 0,
    equipe: equipe.filter((u) => u.ativo && u.chats.includes(chat.slug)).map((u) => u.nome.trim() || u.login),
  };
}

/** Monta os cards de todos os chats monitorados, já ordenados para a grade. */
export async function buildClientes(): Promise<ClienteLinha[]> {
  const now = Date.now();
  const registroLinhas = registroDeLinhas();
  const multiLinha = linhasAtivas(registroLinhas).length > 1;
  const linhaRotuloDaLinha = (id?: string) => (id ? linhaPorId(id, registroLinhas)?.rotulo : undefined);
  const linhaCorDaLinha = (id?: string) => (id ? linhaPorId(id, registroLinhas)?.cor : undefined);
  const [groups, contacts, triage, equipe, orcStore, crm, osMap, baseline, ctxAtribuicao, canonicoDe, expediente] = await Promise.all([
    listGroups(),
    buildContacts(),
    readTriage(),
    lerUsuarios(),
    lerOrcamentos(),
    lerContatosCrm().catch(() => null),
    lerOS().catch((): Record<string, EstadoOS> => ({})),
    lerBaseline(),
    contextoAtribuicao().catch(() => null),
    canonicoGlobal().catch(() => (s: string) => s),
    lerExpedienteWeb(),
  ]);
  // Meta de 1ª resposta por departamento (min de expediente), como na Caixa; sem meta, o anel segue a régua de tempo.
  const metasSla = new Map<string, number>();
  for (const d of ctxAtribuicao?.departamentos ?? []) {
    if (d.metaPrimeiraRespostaMin && d.metaPrimeiraRespostaMin > 0) metasSla.set(d.id, d.metaPrimeiraRespostaMin);
  }
  const paraVisao: Array<CandidatoVisao & { ts: string }> = [];
  const existentes = new Set(groups.map((g) => chaveDoGrupo(g)));

  const cards = await Promise.all(
    groups.map(async (g: GroupSummary): Promise<ClienteLinha> => {
      const chave = chaveDoGrupo(g);
      const messages = await readGroupRecords(chave);
      const verdict = evaluateGroup(messages, contacts);
      const sla = esperaDoChat(verdict, triage.resolved[chave], now);
      const aguardando = sla !== null;
      // Departamento pela atribuição canônica (DM partida telefone × LID é uma conversa só), como na Caixa.
      const departamentoId = ctxAtribuicao ? atribuicaoDaConversa(canonicoDe(chave), ctxAtribuicao).departamento : null;
      // Papel de quem mandou: a equipe conversando no grupo não é demanda do cliente.
      const comPapel = messages.map((m) => ({
        timestamp: m.timestamp,
        fromMe: Boolean(m.fromMe),
        papel: roleOf(contacts, numberFromJid(m.sender ?? '')),
      }));
      const ultimaTimestamp = g.lastTimestamp;
      // DM partido (telefone e LID): os orçamentos das duas pontas contam juntos.
      const irmaos = resolverIrmaosDmDe(chave, contacts, existentes).irmaos;
      const chavesVisto = [...new Set([chave, ...irmaos])];
      const vistoEm = vistoEfetivo(triage.lastSeen, chavesVisto, baseline);
      const markedUnread = chavesVisto.some((k) => Boolean(triage.markedUnread[k]));
      const temMsgNova = Boolean(
        sla && verdict && temMensagemNova({ ultimaMsgEm: verdict.timestamp, vistoEm, markedUnread }),
      );
      const msgsOrc = irmaos.length > 1 ? fundirMensagens(await Promise.all(irmaos.map((s) => readGroupRecords(s)))) : messages;
      const orc = resumirOrcamentos(irmaos, msgsOrc, orcStore);
      const etiquetas = triage.etiquetas[chave] ?? [];
      // Foto enviada em chat pessoal não vai para a IA.
      if (!(etiquetas.includes('Pessoal') && etiquetas.length === 1)) {
        for (const m of messages) {
          if (precisaVisao(m) && !orcStore.visao[m.id] && now - Date.parse(m.timestamp) < JANELA_MS) {
            paraVisao.push({ id: m.id, mediaPath: m.mediaPath, ts: m.timestamp });
          }
        }
      }

      const puro = g.slug;
      const idDm = /^dm-\d+$/.exec(puro)?.[0].slice(3);
      const telefoneCanonico = idDm ? (contacts.phones.get(idDm) ?? (/^\d{8,}$/.test(idDm) ? idDm : null)) : null;
      return {
        slug: chave,
        linha: g.linha,
        linhaRotulo: multiLinha ? (linhaRotuloDaLinha(g.linha) ?? null) : null,
        linhaCor: multiLinha ? (linhaCorDaLinha(g.linha) ?? null) : null,
        telefoneCanonico,
        nome: g.name,
        tipo: tipoDoSlug(g.slug),
        avatarPath: g.avatarPath,
        ultimaPreview: g.lastPreview,
        ultimaTimestamp,
        atividadeLabel: rotuloTempo(ultimaTimestamp, now),
        mensagens: g.messageCount,
        nota: primeiraLinha(triage.notes[chave]),
        naoLidas: temMsgNova ? Math.max(1, g.unread) : markedUnread ? Math.max(1, g.unread) : g.unread,
        desatualizado:
          g.lastActivity != null &&
          g.lastActivity * 1000 - (ultimaTimestamp ? new Date(ultimaTimestamp).getTime() : 0) >
            5 * 60_000,
        etiquetas,
        silenciado: Boolean(triage.muted[chave]),
        aguardando,
        waitingMs: sla?.waitingMs ?? 0,
        temMsgNova,
        ultimaEsperaEm: sla && verdict ? verdict.timestamp : null,
        slaNivel: sla
          ? nivelSlaDaEspera(sla.waitingSince, departamentoId ? metasSla.get(departamentoId) : undefined, now, expediente)
          : null,
        band: sla?.band ?? null,
        waitingLabel: sla?.label ?? null,
        orcamentos: orc.total,
        ultimoOrcamento: orc.ultimo,
        veiculo: (() => {
          const contato = crm
            ? irmaos.map((id) => crm[id]).find(Boolean) ?? null
            : null;
          const principal = veiculoPrincipal(veiculosEfetivos(contato));
          if (!principal) return null;
          const placa = principal.placaNormalizada ? formatarPlaca(principal.placaNormalizada) : '';
          const rotulo = [principal.modelo, principal.ano ? String(principal.ano) : ''].filter(Boolean).join(' ');
return [placa, rotulo].filter(Boolean).join(' · ') || null;
        })(),
        osEtapa: osMap[chave]?.etapa ?? null,
        osPrevisaoEm: osMap[chave]?.previsaoEm ?? null,
        osAtrasada: previsaoAtrasada(osMap[chave], now),
        ...atividadeDoChat({ slug: chave, nome: g.name, mensagens: comPapel }, equipe, now),
      };
    }),
  );

  // Mais recentes primeiro: o que acabou de sair entra na lista antes do histórico.
  paraVisao.sort((a, b) => b.ts.localeCompare(a.ts));
  dispararClassificacao(paraVisao);
  return ordenarCards(cards);
}
