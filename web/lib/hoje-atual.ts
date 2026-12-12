import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { readStatus } from './config';
import { conversasDaRequisicao } from './caixa-dados';
import { lerCsat } from './csat';
import { lerConfigDono } from './equipe/departamentos';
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
import { chaveDoGrupo } from './data';
import { buildInbox } from './inbox';
import { idDaLinhaPadrao, linhasAtivas } from './linhas';
import { listarJobs } from './jobs';
import { lerOrcamentos } from './orcamentos';
import { statusEfetivo } from './orcamento-status';
import { resumoDeHoje } from './painel';
import { conversasDoAtendimento } from './painel-atual';
import { DATA_DIR, dirDaLinha, registroDeLinhas } from './paths';
import { resumoEsperandoPorLinha, type ResumoEsperandoPorLinha } from './hoje';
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
  linha?: string;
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
  esperando: { total: number; acimaDe4h: number; paradas: number; linhas: LinhaEsperando[]; porLinha?: ResumoEsperandoPorLinha[] };
  primeiraResposta: { medianaMs: number | null; respostas: number };
  ia: { enviadasHoje: number; interrompidasHoje: number; autonomo: number };
  sinais: { total: number; itens: Array<SinalDoDia & ChatHoje> };
  /** Nome e foto por slug, para a fila da IA (que só traz o slug) achar o chat. */
  chats: Record<string, ChatHoje>;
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

/** Transições recentes da fila de envio que os coletores registram (um .entregas.jsonl por linha). */
async function transicoesRecentes(): Promise<Array<{ ts: string; ticket: string; estado: string }>> {
  const linhas: Array<{ ts: string; ticket: string; estado: string }> = [];
  const registro = registroDeLinhas();
  const arquivos = linhasAtivas(registro).length ? linhasAtivas(registro).map((l) => join(dirDaLinha(l.id, registro), '.entregas.jsonl')) : [join(DATA_DIR, '.entregas.jsonl')];
  for (const caminho of arquivos) {
  for (const linha of (await fimDoArquivo(caminho, FIM_DO_REGISTRO)).split('\n')) {
    try {
      const l = JSON.parse(linha) as { ts?: unknown; ticket?: unknown; estado?: unknown };
      if (typeof l.ts === 'string' && typeof l.ticket === 'string' && typeof l.estado === 'string') {
        linhas.push({ ts: l.ts, ticket: l.ticket, estado: l.estado });
      }
    } catch {
      // linha vazia ou cortada
    }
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
  const [inbox, status, triagem, conversas, transicoes, csatLista, configDono] = await Promise.all([
    buildInbox({ grupos }),
    readStatus(),
    readTriage(),
    conversasDoAtendimento(),
    transicoesRecentes(),
    lerCsat().catch(() => []),
    lerConfigDono().catch(() => null),
  ]);

  const chats: Record<string, ChatHoje> = {};
  for (const g of grupos) {
    chats[chaveDoGrupo(g)] = { nome: g.name, avatarPath: g.avatarPath };
    if (!chats[g.slug]) chats[g.slug] = { nome: g.name, avatarPath: g.avatarPath };
  }
  const porSlug = new Map(grupos.map((g) => [chaveDoGrupo(g), g]));
  const chat = (slug: string, nome?: string): ChatHoje => chats[slug] ?? { nome: nome ?? slug, avatarPath: null };

  const corteCsat = configDono?.csatNotaBaixaMax ?? 2;
  const sinais = sinaisDoDia(inbox, agoraMs, {
    sinaisIgnorados: triagem.sinaisIgnorados,
    muted: triagem.muted,
    csatBaixas: csatLista
      .filter((c) => c.nota <= corteCsat)
      .map((c) => ({ slug: c.slug, nome: chats[c.slug]?.nome, nota: c.nota, timestamp: c.timestamp })),
    orcamentosSemRetorno: await orcamentosSemRetorno(chats),
  });
  const hoje = resumoDeHoje(conversas, agoraMs);

  return {
    agoraMs,
    data: dataPorExtenso(agoraMs),
    whatsapp: { estado: estadoDoWhatsApp(status), grupos: status.watchedCount },
    esperando: {
      ...resumoEsperando(inbox),
      ...(linhasAtivas(registroDeLinhas()).length > 1
        ? {
            porLinha: resumoEsperandoPorLinha(
              inbox,
              linhasAtivas(registroDeLinhas()).map((l) => ({ id: l.id, rotulo: l.rotulo })),
              idDaLinhaPadrao(registroDeLinhas()),
            ),
          }
        : {}),
      linhas: inbox.filter((i) => i.waitingMs <= ESPERA_PARADA_MS).slice(0, LINHAS_POR_CARD).map((i) => {
        const g = porSlug.get(i.slug);
        return {
          slug: i.slug,
          linha: i.linha,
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
  };
}
