import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { dsAgendaCriar, dsAgendaEstado } from "./data-source";
import type { EntradaEvento, Evento } from "./google/evento";
import { writeJsonAtomic } from "./json-store";
import { aprovarJob, criarJob, type JobPainel } from "./jobs";
import { normalizarChave, slugDeChave } from "./linhas";
import { DATA_DIR, registroDeLinhas } from "./paths";
import { readTriage } from "./triage";
import { veiculosEfetivos, type Veiculo } from "./veiculos";
import { lerContatosCrm } from "./contatos-crm";
import { destinoDaChave } from "./equipe/destino";

/**
 * Agendamento a partir da conversa (Feature B): o registro local em
 * `.agendamentos.json` existe SEMPRE (fonte da lista do Hoje e da vida sem
 * Google); quando a agenda está conectada, o evento nasce lá também e o
 * registro guarda o `googleEventId`. Lembrete D-1 vira job aprovável.
 */

export interface AgendamentoRecord {
  id: string;
  chave: string;
  slug: string;
  servico: string;
  veiculoId?: string;
  inicio: string;
  fim?: string;
  googleEventId?: string;
  estado: "google" | "local";
  criadoEm: string;
  criadoPor: string;
  lembreteJobId?: string;
}

const arquivo = (dataDir = DATA_DIR) => join(dataDir, ".agendamentos.json");

export async function lerAgendamentos(
  dataDir = DATA_DIR,
): Promise<Record<string, AgendamentoRecord>> {
  try {
    const j = JSON.parse(await readFile(arquivo(dataDir), "utf8")) as unknown;
    return j && typeof j === "object" && !Array.isArray(j) ? (j as Record<string, AgendamentoRecord>) : {};
  } catch {
    return {};
  }
}

let fila: Promise<unknown> = Promise.resolve();

export function alterarAgendamentos(
  mudar: (s: Record<string, AgendamentoRecord>) => void,
  dataDir = DATA_DIR,
): Promise<Record<string, AgendamentoRecord>> {
  const passo = fila.then(async () => {
    const s = await lerAgendamentos(dataDir);
    mudar(s);
    await writeJsonAtomic(arquivo(dataDir), s);
    return s;
  });
  fila = passo.catch(() => undefined);
  return passo;
}

/** Próximos agendamentos (a partir de agora, dentro da janela), ordenados. */
export async function proximosAgendamentos(
  agoraMs: number = Date.now(),
  dias = 7,
  dataDir = DATA_DIR,
): Promise<AgendamentoRecord[]> {
  const todos = await lerAgendamentos(dataDir);
  const ate = agoraMs + dias * 86_400_000;
  return Object.values(todos)
    .filter((a) => {
      const t = Date.parse(a.inicio);
      return Number.isFinite(t) && t >= agoraMs - 3_600_000 && t <= ate;
    })
    .sort((a, b) => (a.inicio < b.inicio ? -1 : 1));
}

export function textoConfirmacaoAgendamento(a: {
  servico: string;
  inicio: string;
  veiculoRotulo?: string | null;
}): string {
  const quando = new Date(a.inicio).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const veiculo = a.veiculoRotulo?.trim() ? ` do ${a.veiculoRotulo.trim()}` : "";
  return `Seu ${a.servico}${veiculo} ficou marcado para ${quando}. Qualquer mudança me chama por aqui!`;
}

export function textoLembreteAgendamento(a: {
  servico: string;
  inicio: string;
  veiculoRotulo?: string | null;
}): string {
  const quando = new Date(a.inicio).toLocaleString("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  const veiculo = a.veiculoRotulo?.trim() ? ` do ${a.veiculoRotulo.trim()}` : "";
  return `Passando para lembrar: seu ${a.servico}${veiculo} é ${quando}. Te esperamos!`;
}

export interface CriarAgendamentoDeps {
  /** Cria o evento no Google; lança quando desconectado/indisponível. */
  criarEventoGoogle?: (e: EntradaEvento) => Promise<Evento>;
  /** Resolve o JID da conversa (testes injetam; default = destinoDaChave). */
  resolverJid?: (chave: string) => Promise<string | null>;
  /** DATA_DIR do store local (testes injetam pasta temporária). */
  dataDir?: string;
  /** Cria o job de lembrete; devolve o id. */
  criarLembrete?: (args: {
    chave: string;
    slug: string;
    jid: string;
    texto: string;
    executarEm: string;
    estado: "agendada" | "aguardando_aprovacao";
    payload: Record<string, unknown>;
  }) => Promise<string>;
  agora?: () => number;
}

async function googlePadrao(e: EntradaEvento): Promise<Evento> {
  const estado = await dsAgendaEstado();
  if (!estado.conectado) throw new Error("agenda desconectada, reconecte em /agenda");
  return dsAgendaCriar(e);
}

export async function criarAgendamentoServico(
  opts: {
    chave: string;
    slug: string;
    servico: string;
    inicio: string;
    fim?: string | null;
    veiculoId?: string;
    por: string;
  },
  deps: CriarAgendamentoDeps = {},
): Promise<{ agendamento: AgendamentoRecord; confirmacaoTexto: string; destinoJid: string | null }> {
  const agora = deps.agora?.() ?? Date.now();
  const agoraIso = new Date(agora).toISOString();
  const registro = (() => {
    try {
      return registroDeLinhas();
    } catch {
      return undefined;
    }
  })();
  const chaveNormalizada = normalizarChave(opts.chave, registro);
  // O coletor procura a conversa pelo SLUG PURO (diretório em DATA_DIR);
  // a chave composta só identifica a linha. Nunca passar a chave composta
  // como slug (quebra lembrete/ausência em linha secundária).
  const slugPuro = slugDeChave(chaveNormalizada, registro);

  const [contato, destinoJid] = await Promise.all([
    lerContatosCrm()
      // CRM é indexado pela chave canônica (composta na linha secundária, slug
      // puro na principal). Nunca cair no slug puro quando a chave é composta:
      // leria a ficha da linha principal com o mesmo slug.
      .then((crm) => crm[chaveNormalizada] ?? null)
      .catch(() => null),
    (deps.resolverJid ? deps.resolverJid(chaveNormalizada) : destinoDaChave(chaveNormalizada)).catch(() => null),
  ]);
  const veiculo: Veiculo | null = contato
    ? (veiculosEfetivos(contato).find((v) => v.id === opts.veiculoId) ??
      veiculosEfetivos(contato)[0] ??
      null)
    : null;
  const veiculoRotulo = veiculo
    ? [veiculo.marca, veiculo.modelo].filter(Boolean).join(" ") || veiculo.modelo
    : null;

  const titulo = `${opts.servico}${veiculoRotulo ? ` — ${veiculoRotulo}` : ""}`;
  let googleEventId: string | undefined;
  let estado: AgendamentoRecord["estado"] = "local";
  try {
    const evento = await (deps.criarEventoGoogle ?? googlePadrao)({
      titulo,
      inicio: opts.inicio,
      ...(opts.fim ? { fim: opts.fim } : {}),
      descricao: `Agendado pela conversa ${chaveNormalizada}`,
    });
    googleEventId = evento.id;
    estado = "google";
  } catch {
    // Desconectado/indisponível: o registro local é a verdade — nunca perde o agendamento.
    estado = "local";
  }

  const base: AgendamentoRecord = {
    id: randomUUID(),
    chave: chaveNormalizada,
    slug: slugPuro,
    servico: opts.servico,
    ...(veiculo?.id ? { veiculoId: veiculo.id } : {}),
    inicio: opts.inicio,
    ...(opts.fim ? { fim: opts.fim } : {}),
    ...(googleEventId ? { googleEventId } : {}),
    estado,
    criadoEm: agoraIso,
    criadoPor: opts.por,
  };

  // Lembrete D-1 como job aprovável (só quando há folga de 24h).
  const executarLembrete = new Date(Date.parse(opts.inicio) - 86_400_000);
  let lembreteJobId: string | undefined;
  if (destinoJid && executarLembrete.getTime() > agora) {
    const criarLembrete =
      deps.criarLembrete ??
      (async (args) =>
        (
          await criarJob({
            tipo: "agendamento",
            chave: args.chave,
            slug: args.slug,
            jid: args.jid,
            texto: args.texto,
            executarEm: args.executarEm,
            estado: args.estado,
            payload: args.payload,
          })
        ).id);
    const triage = await readTriage().catch(() => null);
    const autonomo = triage?.autonomo?.[chaveNormalizada] === true;
    lembreteJobId = await criarLembrete({
      chave: chaveNormalizada,
      slug: slugPuro,
      jid: destinoJid,
      texto: textoLembreteAgendamento({ servico: opts.servico, inicio: opts.inicio, veiculoRotulo }),
      executarEm: executarLembrete.toISOString(),
      estado: autonomo ? "agendada" : "aguardando_aprovacao",
      payload: { agendamentoId: base.id },
    }).catch(() => undefined);
  }

  const agendamento: AgendamentoRecord = {
    ...base,
    ...(lembreteJobId ? { lembreteJobId } : {}),
  };
await alterarAgendamentos((s) => {
    s[agendamento.id] = agendamento;
  }, deps.dataDir);
  return {
    agendamento,
    confirmacaoTexto: textoConfirmacaoAgendamento({
      servico: opts.servico,
      inicio: opts.inicio,
      veiculoRotulo,
    }),
    destinoJid,
  };
}

export { aprovarJob };
