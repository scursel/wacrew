import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { readStatus } from './config';
import { conversasDaRequisicao } from './caixa-dados';
import {
  dataPorExtenso,
  type EstadoWhatsApp,
  estadoDoWhatsApp,
  interrompidasHoje,
  ESPERA_PARADA_MS,
  resumoEsperando,
  type SinalDoDia,
  sinaisDoDia,
} from './hoje';
import { buildInbox } from './inbox';
import { listarJobs } from './jobs';
import { proximosAgendamentos } from './agendamento';
import { lerContatosCrm } from './contatos-crm';
import { lerExpedienteWeb } from './expediente-web';
import { lerOrcamentos } from './orcamentos';
import { textoPosVenda, vencendoEstaSemana, type ItemPosVenda } from './posvenda';
import { statusEfetivo } from './orcamento-status';
import { resumoDeHoje } from './painel';
import { conversasDoAtendimento } from './painel-atual';
import { DATA_DIR } from './paths';
import { readTriage } from './triage';

/** Quantas linhas cada card do Hoje mostra (cabem na altura padrão do card). */
const LINHAS_POR_CARD = 5;
/** Um dia de transições da fila cabe com folga no fim do registro de entregas. */
const FIM_DO_REGISTRO = 256 * 1024;

export interface ChatHoje {
  nome: string;
  avatarPath: string | null;
}

export interface LinhaEsperando {
  slug: string;
  nome: string;
  avatarPath: string | null;
  etiqueta: string | null;
  mencao: boolean;
  quem: string;
  previa: string;
  waitingMs: number;
  naoLidas: number;
}

export interface DadosHoje {
  agoraMs: number;
  /** "Segunda, 12 de outubro". */
  data: string;
  whatsapp: { estado: EstadoWhatsApp; grupos: number };
  esperando: { total: number; acimaDe4h: number; paradas: number; linhas: LinhaEsperando[] };
  primeiraResposta: { medianaMs: number | null; respostas: number };
  ia: { enviadasHoje: number; interrompidasHoje: number; autonomo: number };
  sinais: { total: number; itens: Array<SinalDoDia & ChatHoje> };
  /** Nome e foto por slug, para a fila da IA (que só traz o slug) achar o chat. */
  chats: Record<string, ChatHoje>;
  /** Pós-venda vencendo esta semana (Feature A), com job pendente quando houver. */
  posVenda: PosVendaHoje[];
  /** Agendamentos dos próximos 7 dias (Feature B), do registro local. */
  agendamentos: AgendamentoHoje[];
}

export interface AgendamentoHoje {
  id: string;
  chave: string;
  slug: string;
  nome: string;
  servico: string;
  inicio: string;
  estado: "google" | "local";
}

export interface PosVendaHoje extends ItemPosVenda {
  textoSugerido: string;
  jobPendenteId: string | null;
  jobPendenteEstado: string | null;
}

/** O fim de um arquivo grande (sem a primeira linha, que pode vir cortada). */
async function fimDoArquivo(caminho: string, bytes: number): Promise<string> {
  let arquivo: Awaited<ReturnType<typeof open>>;
  try {
    arquivo = await open(caminho, 'r');
  } catch {
    return '';
  }
  try {
    const { size } = await arquivo.stat();
    const inicio = Math.max(0, size - bytes);
    const buf = Buffer.alloc(size - inicio);
    await arquivo.read(buf, 0, buf.length, inicio);
    const texto = buf.toString('utf8');
    return inicio > 0 ? texto.slice(texto.indexOf('\n') + 1) : texto;
  } finally {
    await arquivo.close();
  }
}

/** Transições recentes da fila de envio que o coletor registra (só existe onde ele roda). */
async function transicoesRecentes(): Promise<Array<{ ts: string; ticket: string; estado: string }>> {
  const linhas: Array<{ ts: string; ticket: string; estado: string }> = [];
  for (const linha of (await fimDoArquivo(join(DATA_DIR, '.entregas.jsonl'), FIM_DO_REGISTRO)).split('\n')) {
    try {
      const l = JSON.parse(linha) as { ts?: unknown; ticket?: unknown; estado?: unknown };
      if (typeof l.ts === 'string' && typeof l.ticket === 'string' && typeof l.estado === 'string') {
        linhas.push({ ts: l.ts, ticket: l.ticket, estado: l.estado });
      }
    } catch {
      // linha vazia ou cortada
    }
  }
  return linhas;
}

/** Orçamentos em `sem_retorno` efetivo (h48 saiu sem resposta) para o sinal do Hoje. */
async function orcamentosSemRetorno(
  chats: Record<string, ChatHoje>,
): Promise<Array<{ slug: string; nome: string; desdeIso: string }>> {
  const [store, jobs] = await Promise.all([lerOrcamentos(), listarJobs()]);
  const h48Enviadas = new Set(
    jobs
      .filter((j) => j.payload?.etapa === "h48" && j.estado === "enviada")
      .map((j) => String(j.payload?.registroId ?? "")),
  );
  const out: Array<{ slug: string; nome: string; desdeIso: string }> = [];
  for (const reg of Object.values(store.registros)) {
    if (statusEfetivo(reg, h48Enviadas.has(reg.id)) !== "sem_retorno") continue;
    const slug = reg.chave;
    out.push({ slug, nome: chats[slug]?.nome ?? slug, desdeIso: reg.criadoEm });
  }
  return out;
}

/** Tudo o que a tela Hoje mostra e mora no disco do painel (agenda e fila vêm do navegador). */
export async function montarHojeAtual(): Promise<DadosHoje> {
  const agoraMs = Date.now();
  // Uma leitura da lista de conversas por requisição: a casca, a caixa e as contas dividem a mesma.
  const grupos = await conversasDaRequisicao();
const [inbox, status, triagem, conversas, transicoes, crm, expediente, jobsColetor] = await Promise.all([
    buildInbox({ grupos }),
    readStatus(),
    readTriage(),
    conversasDoAtendimento(),
    transicoesRecentes(),
    lerContatosCrm().catch(() => ({})),
    lerExpedienteWeb(),
    listarJobs(),
  ]);
  const posVenda: PosVendaHoje[] = vencendoEstaSemana(crm, agoraMs, expediente.timezone).map(
    (item) => {
      const pendente = jobsColetor.find(
        (j) =>
          j.tipo === "posvenda" &&
          (j.estado === "aguardando_aprovacao" || j.estado === "agendada") &&
          j.payload?.contatoId === item.contatoId &&
          j.payload?.veiculoId === item.veiculoId,
      );
      return {
        ...item,
        textoSugerido: textoPosVenda(item),
        jobPendenteId: pendente?.id ?? null,
        jobPendenteEstado: pendente?.estado ?? null,
      };
    },
  );

  const chats: Record<string, ChatHoje> = {};
  for (const g of grupos) chats[g.slug] = { nome: g.name, avatarPath: g.avatarPath };
  const porSlug = new Map(grupos.map((g) => [g.slug, g]));
  const chat = (slug: string, nome?: string): ChatHoje => chats[slug] ?? { nome: nome ?? slug, avatarPath: null };

const sinais = sinaisDoDia(inbox, agoraMs, {
    sinaisIgnorados: triagem.sinaisIgnorados,
    muted: triagem.muted,
    orcamentosSemRetorno: await orcamentosSemRetorno(chats),
  });
  const hoje = resumoDeHoje(conversas, agoraMs);

  return {
    agoraMs,
    data: dataPorExtenso(agoraMs),
    whatsapp: { estado: estadoDoWhatsApp(status), grupos: status.watchedCount },
    esperando: {
      ...resumoEsperando(inbox),
      linhas: inbox.filter((i) => i.waitingMs <= ESPERA_PARADA_MS).slice(0, LINHAS_POR_CARD).map((i) => {
        const g = porSlug.get(i.slug);
        return {
          slug: i.slug,
          nome: i.groupName,
          avatarPath: g?.avatarPath ?? null,
          etiqueta: g?.etiquetas?.[0] ?? null,
          mencao: i.reason === 'mentioned',
          quem: i.who,
          previa: i.preview,
          waitingMs: i.waitingMs,
          naoLidas: g?.unread ?? 0,
        };
      }),
    },
    primeiraResposta: { medianaMs: hoje.medianaMs, respostas: hoje.respostas },
    ia: {
      enviadasHoje: hoje.iaEnviadas,
      interrompidasHoje: interrompidasHoje(transicoes, agoraMs),
      autonomo: Object.values(triagem.autonomo).filter(Boolean).length,
    },
    sinais: {
      total: sinais.length,
      itens: sinais.slice(0, LINHAS_POR_CARD).map((s) => ({ ...s, ...chat(s.slug, s.nome), nome: s.nome })),
    },
chats,
    posVenda,
    agendamentos: (await proximosAgendamentos(agoraMs).catch(() => [])).map((a) => ({
      id: a.id,
      chave: a.chave,
      slug: a.slug,
      nome: chats[a.chave]?.nome ?? chats[a.slug]?.nome ?? a.slug,
      servico: a.servico,
      inicio: a.inicio,
      estado: a.estado,
    })),
  };
}
