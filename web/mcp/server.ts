/*
 * Copyright 2026 Rodrigo Sumioshi
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// Primeiro de todos: fixa WAC_DATA_DIR e carrega o .env antes de `../lib/paths` avaliar.
import "./env";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { promisify } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
// Imports do painel entram por caminho RELATIVO, nunca pelo alias "@/": este
// arquivo roda sob tsx (fora do Next), que não resolve os paths do tsconfig —
// o alias passa no tsc e no next build e só quebra na hora de subir o MCP.
import { comConta, contaAtiva, contas, erroDeContas } from "../lib/contas";
import { casaMensagemBusca, normalizarBusca } from "../lib/busca";
import { ErroAntiFlood } from "../lib/anti-flood-feedback";
import { compact } from "../lib/context";
import { dataIsoUtc } from "../lib/data-iso";
import { type MessageView } from "../lib/data";
import { ensureLocalMedia } from "../lib/cloud-media";
import { extractDocumentText } from "../lib/documents";
import { lerCatalogo } from "../lib/catalogo";
import { itensRelevantesPara, REGRA_PRECOS_IA, textoPrecoItem } from "../lib/catalogo-busca";
import { cloudEnabled, mcpRemote } from "../lib/cloud";
import { resolverConversa } from "../lib/equipe/resolver";
import { notaModoLocal } from "../lib/modo-local";
import { DATA_DIR } from "../lib/paths";
import { marcarRajadas } from "../lib/rajada";
import { alvoDaReacao, pastaDoChat } from "../lib/reagir-alvo";
import { canonicalSlug, matchGrupo, slugDoChat } from "../lib/resolve-grupo";
import { slugify } from "../lib/slug";
import { skillDeVoz } from "../lib/skill-voz";
import { filtrarContatos } from "../lib/contatos-filtro";
import { filtrarGrupos } from "../lib/grupos-filtro";
import { fundirMensagens, slugsIrmaosDeDm } from "../lib/dm-irmaos";
import { mediaPathPorId, transcribe, transcribeBatch } from "../lib/transcribe";
import { assistirVideo } from "../lib/assistir-video";
import { continuacaoDoRecorte, recortarMensagens } from "../lib/recorte-mensagens";
import { anotarSaude, lerAvisosDeSaude } from "../lib/saude-ia";
import { conteudoDeMidia, escolherMidia } from "../lib/ultima-midia";
import { selectNew } from "../lib/novidades";
import { baselineDoChat, carregarBaselinePadrao, contextoDeEscrita, type ContextoEscrita } from "../lib/estilo/contexto";
import { resumirEstilo } from "../lib/estilo/resumo";
import { revisar, type Revisao } from "../lib/estilo/revisar";
import { triagemDoGrupo } from "../lib/triagem-grupo";
import { INSTRUCAO_PRIMEIRA_PESSOA, travaAutonoma, travaQueBloqueia, type Trava } from "../lib/estilo/identidade";
import { horaBrt, instrucaoDeSaudacao, saudacaoDoHorario, saudacaoNaEntrega } from "../lib/estilo/saudacao";
import { escolherCandidato } from "../lib/estilo/escolher";
import { avaliarPostura, historicoDaConversa, type LinhaHistorico } from "../lib/estilo/postura";
import { registrarRevisao } from "../lib/estilo/registro";
import {
  dsGroupMessages,
  dsListGroups,
  dsGroupsConfig,
  dsContacts,
  dsTriage,
  dsAgentSeen,
  dsSetAgentSeen,
  dsSetResolved,
  dsSetMuted,
  dsSetNote,
  dsSetAlert,
  dsSetAutonomo,
  dsCancelarEnvio,
  dsLiberarAntiFlood,
  dsStatusEntrega,
  dsSetLatenciaMaxima,
  dsSend,
  dsSendMedia,
  dsEditarPerfil,
  dsEditMessage,
  dsReact,
  dsSetTypos,
  dsSetEtiquetas,
  dsDashboard,
  dsCaixaEntrada,
  dsGerarVoz,
  dsAgendaApagar,
  dsAgendaCriar,
  dsAgendaEditar,
  dsAgendaEstado,
  dsAgendaEventos,
  caminhoEnvioMidia,
  caminhoFotoPerfil,
  validarTamanhoMidia,
  dsLinhas,
  dsContactsDaLinha,
  resolverChaveDoGrupo } from "../lib/data-source";
import { chaveDe, idDaLinhaPadrao, linhaPorId, linhasAtivas, normalizarChave, separarChave } from "../lib/linhas";
import type { EntregaResumo } from "../lib/data-source";
import { diaBrt, resumoParaIa, somarDias } from "../lib/agenda-semana";
import { mensagensDoDiaBrt, validarDataDia } from "../lib/resumo-dia";
import { numberFromJid, roleOf, sendableDmJid } from "../lib/contacts";
import { explicarSinal } from "../lib/dashboard";

// Ambiente (.env da raiz, WAC_DATA_DIR fixo neste repo) é resolvido em ./env, importado
// antes de qualquer lib pra chegar em `paths` já definido.

/**
 * contacts() varre TODOS os messages.jsonl pra montar o índice de ~18k
 * contatos — caro. Cada tool chamava do zero (atrito #15: pesava no envio DM e
 * no modo autônomo). O MCP server fica vivo durante a sessão MCP, então cacheamos
 * com TTL curto: várias tools na mesma sessão reusam, mas contatos novos entram
 * em até CONTACTS_TTL_MS. Invalida sozinho — sem stale eterno.
 */
const CONTACTS_TTL_MS = 60_000;
let contactsCache: { at: number; value: Awaited<ReturnType<typeof dsContacts>> } | null = null;
async function contacts(): Promise<Awaited<ReturnType<typeof dsContacts>>> {
  const now = Date.now();
  if (contactsCache && now - contactsCache.at < CONTACTS_TTL_MS) return contactsCache.value;
  const value = await dsContacts();
  contactsCache = { at: now, value };
  return value;
}

/**
 * Mensagens de uma conversa. Pra DM, funde os slugs irmãos (telefone e LID da
 * mesma pessoa) — senão quem lê um só perde metade da conversa até o
 * reconciliador do coletor fundir os diretórios.
 */
async function mensagensDaConversa(chave: string): Promise<{ msgs: MessageView[]; slugs: string[] }> {
  const registro = await dsLinhas().catch(() => undefined);
  const { slug } = separarChave(chave, registro);
  if (!/^dm-\d+$/.test(slug)) return { msgs: await dsGroupMessages(chave), slugs: [chave] };
  const existentes = new Set(
    (await dsListGroups()).map((g) => g.chave ?? (registro && g.linha ? chaveDe(g.linha, g.slug, registro) : g.slug)),
  );
  const slugs = slugsIrmaosDeDm(chave, await contacts(), existentes);
  if (slugs.length === 1) return { msgs: await dsGroupMessages(slugs[0] ?? chave), slugs };
  const listas = await Promise.all(slugs.map((sl) => dsGroupMessages(sl)));
  return { msgs: fundirMensagens(listas), slugs };
}

/**
 * Contexto de escrita de um chat: últimas mensagens da conta e do cliente,
 * estado da conversa e baseline do operador. Falha em qualquer ponto degrada
 * para "sem janela" (o guard ainda roda nos bloqueios), nunca para pular.
 */
async function contextoDoChat(
  grupo: string,
  verificarTrava = true,
): Promise<{
  slug: string;
  label: string;
  jid: string | null;
  ctx: ContextoEscrita;
  modo: "confirmar" | "autonomo";
  typos: boolean;
  latenciaMaxima_s: number | undefined;
  trava: Trava | null;
  historico: LinhaHistorico[];
  linha?: string;
}> {
  const destino = await resolveDestino(grupo);
  const slug = destino.slug ?? slugify(grupo);
  const padrao = await carregarBaselinePadrao(DATA_DIR);
  // Um fetch de triagem serve modo, typos e latência.
  const t = await dsTriage().catch(() => ({
    autonomo: {} as Record<string, boolean>,
    typos: {} as Record<string, boolean>,
    latenciaMaxima: {} as Record<string, number>,
  }));
  const modo = t.autonomo?.[slug] === true ? "autonomo" : "confirmar";
  let ctx: ContextoEscrita;
  let trava: Trava | null = null;
  let historico: LinhaHistorico[] = [];
  let conversa: Awaited<ReturnType<typeof mensagensDaConversa>> | undefined;
  let c: Awaited<ReturnType<typeof contacts>> | undefined;
  try {
    conversa = await mensagensDaConversa(slug);
    c = await contacts();
    const { msgs } = conversa;
    ctx = contextoDeEscrita(msgs, c, new Date(), baselineDoChat(slug, msgs, padrao));
    historico = historicoDaConversa(msgs, c);
  } catch {
    ctx = contextoDeEscrita([], { names: new Map(), ownIds: new Set(), teamIds: new Set(), phones: new Map(), lids: new Set(), hasSidecar: false } as never, new Date(), padrao);
  }
  if (verificarTrava && modo === "autonomo" && conversa && c) {
    trava = await travaAutonoma(conversa.msgs, c, new Date());
  }
  const typos = t.typos?.[slug] === true;
  const latenciaMaxima_s = t.latenciaMaxima?.[slug];
  return { slug, label: destino.label, jid: destino.jid, ctx, modo, typos, latenciaMaxima_s, trava, historico, linha: destino.linha };
}

/** Postura do rascunho (entendimento, concordância, conserto); falha da chamada não segura o envio. */
async function posturaDoRascunho(historico: LinhaHistorico[], baloes: string[]) {
  const p = await avaliarPostura({ historico, baloes });
  if (p.aviso) process.stderr.write(`[whatsapp-mcp] ${p.aviso}\n`);
  if (p.erro) process.stderr.write(`[whatsapp-mcp] ${p.erro}\n`);
  await anotarPostura(p);
  return p;
}

/** Só conta o que de fato tentou avaliar: "não precisava" não é sucesso nem falha. */
async function anotarPostura(p: { avaliado: boolean; erro?: string }) {
  if (p.erro) await anotarSaude("postura", p.erro);
  else if (p.avaliado) await anotarSaude("postura", null);
}

/**
 * No modo autônomo, o agente sai de cena quando o operador assume na mão ou
 * quando o contato pergunta se é IA. No `confirmar` o operador vê o texto antes.
 */
function recusaAutonoma(
  modo: "confirmar" | "autonomo",
  trava: Trava | null,
  acao: string,
  operadorPediu = false,
) {
  const t = travaQueBloqueia(modo, trava, operadorPediu);
  if (!t) return null;
  if (t.regra === "perguntou_ia") {
    const resposta = { ok: false, trava_autonoma: t, error: `modo autônomo travado (${t.regra}); nada foi ${acao}. ${t.motivo}.` };
    return { ...text(resposta), structuredContent: resposta, isError: true };
  }
  const saida = " Se o operador pediu este envio agora, chame de novo com `operador_pediu: true`.";
  return fail(`modo autônomo travado (${t.regra}); nada foi ${acao}. ${t.motivo}.${saida}`);
}

const OPERADOR_PEDIU = z
  .boolean()
  .optional()
  .describe(
    "true SÓ quando o operador pediu, nesta conversa, este envio pra este chat. Libera a trava do autônomo " +
      "de quando ele respondeu pelo celular (`operador_assumiu`); nunca a de 'é IA?' (`perguntou_ia`). " +
      "Nunca use por conta própria pra contornar a trava.",
  );

/**
 * Quando o agente leu cada chat pela última vez (preparar_resposta/ler_mensagens).
 * O responder manda `decorrido_s` = tempo desde essa leitura: a latência humana
 * desconta o que o agente já gastou pensando, senão a espera soma duas vezes.
 */
const ultimaLeitura = new Map<string, number>();

function decorridoDesdeLeitura(slug: string): number | undefined {
  const t = ultimaLeitura.get(slug);
  return t ? Math.round((Date.now() - t) / 1000) : undefined;
}

function formatarPrevisao(s: number | undefined): string {
  if (s === undefined) return "?";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1).replace(/\.0$/, "")} h`;
}

/**
 * Frase de status pro agente com o tempo que a entrega de fato leva: "0/3" no
 * meio da digitação é normal, não travamento — sem isso o agente conclui que o
 * serviço caiu e reenvia.
 */
export function descreverEntrega(e: EntregaResumo, agora: number = Date.now()): string {
  const base = `Ticket ${e.ticket}: ${e.estado}${e.motivo ? ` (${e.motivo})` : ""}, ${e.enviados}/${e.total} balões`;
  if (e.estado === "agendado") {
    const falta = Math.max(0, (new Date(e.entregarEm).getTime() - agora) / 1000);
    return `${base}. Começa a digitar em ~${formatarPrevisao(falta)}` + (e.duracao_s !== undefined ? ` e leva mais ~${formatarPrevisao(e.duracao_s)} pra sair inteira.` : ".");
  }
  if (e.estado === "entregando") {
    const ha = e.iniciadoEm ? Math.max(0, (agora - new Date(e.iniciadoEm).getTime()) / 1000) : undefined;
    const resta = e.duracao_s !== undefined && ha !== undefined ? Math.max(0, e.duracao_s - ha) : undefined;
    return (
      `${base}. Digitando${ha !== undefined ? ` há ${formatarPrevisao(ha)}` : ""}` +
      (resta !== undefined ? `, deve terminar em ~${formatarPrevisao(resta)}` : "") +
      ". É o ritmo humano da entrega, não travamento; espere antes de reenviar."
    );
  }
  return `${base}.`;
}

function pendingMedia(msgs: MessageView[]): string[] {
  return msgs
    .filter((m) => (m.type === "audio" || m.type === "video") && !m.transcript && m.mediaPath)
    .map((m) => m.mediaPath as string);
}

/**
 * Resolve o mediaPath de uma tool de mídia: usa `mediaPath` se veio, senão pega
 * a última mídia do grupo entre `tipos` (quando `ultima` ou nenhum path foi
 * dado). Devolve {path} ou {erro} pra a tool falhar com mensagem clara.
 */
/** Resolve o `grupo` que o agente passou (slug, nome, jid ou nome novo de renomeado) pro slug estável. */
async function slugDeChat(grupo: string): Promise<{ slug: string; nota_slug?: string }> {
  const registro = await dsLinhas().catch(() => undefined);
  const normalizada = normalizarChave(grupo, registro);
  if (normalizada.includes("--")) return { slug: normalizada };
  const pedida = linhaDoPedido.getStore();
  const padraoId = registro ? idDaLinhaPadrao(registro) : "principal";
  const linhaId = pedida ?? padraoId;
  if (pedida && registro && pedida !== padraoId && !linhaPorId(pedida, registro)) {
    throw new Error(`linha desconhecida: "${pedida}"`);
  }
  const config =
    !pedida && (!registro || linhasAtivas(registro).length <= 1)
      ? await dsGroupsConfig()
      : await dsGroupsConfig(linhaId);
  const r = slugDoChat(grupo.trim(), config);
  const completa = registro ? chaveDe(linhaId, r.slug, registro) : r.slug;
  const nota = r.nota_slug ?? (completa !== grupo ? `lendo "${completa}" (chave de "${grupo}")` : undefined);
  return { slug: completa, ...(nota ? { nota_slug: nota } : {}) };
}

async function resolverMidia(
  grupo: string,
  mediaPath: string | undefined,
  tipos: readonly string[],
): Promise<{ path: string; msg: MessageView | null } | { erro: string }> {
  if (mediaPath) {
    // Com path explícito a leitura só enriquece id/hora: se falhar, segue sem eles, mas avisa no stderr.
    let msgs: MessageView[] = [];
    try {
      msgs = (await mensagensDaConversa(grupo)).msgs;
    } catch (e) {
      process.stderr.write(`[whatsapp-mcp] sem id/hora da mídia em "${grupo}": ${e instanceof Error ? e.message : e}\n`);
    }
    return escolherMidia(msgs, mediaPath, tipos) ?? { erro: `mídia "${mediaPath}" inválida` };
  }
  // Sem path, a leitura é a própria busca: se falhar, o erro real sobe.
  const r = escolherMidia((await mensagensDaConversa(grupo)).msgs, undefined, tipos);
  return r ?? { erro: `nenhuma mídia (${tipos.join("/")}) encontrada em "${grupo}"` };
}

/**
 * `instructions` do servidor: o cliente MCP carrega este texto no início da sessão,
 * junto com os nomes das tools (antes mesmo dos schemas, quando o tool search está
 * ligado). É o único lugar que garante que a regra chegue ao agente ANTES de ele
 * decidir enviar. Teto de 2KB no Claude Code — o que passar disso é truncado.
 */
const VOZ = skillDeVoz();

const CONTAS = contas();

/** Linha pedida na chamada (`linha` da tool, fatia 10): o destino lê daqui quando a tool não passa explícito. */
const linhaDoPedido = new AsyncLocalStorage<string | undefined>();

const INSTRUCTIONS_BASE = [
  "Coletor de WhatsApp: ler histórico, acompanhar chats e responder por eles.",
  "",
  "ANTES DE ESCREVER mensagem pro WhatsApp (responder, responder_midia, editar_mensagem),",
  VOZ.preenchida
    ? `CARREGUE a skill de voz do operador (tool Skill): \`${VOZ.nome}\`.`
    : "CARREGUE a skill de voz do operador (`voz-do-operador` ou a versão preenchida).",
  "Ela define grafia e registro dele; sem ela a msg sai com cara de IA. Se ainda tiver",
  "placeholders ou não existir, siga com cuidado normal e avise o operador.",
  "Depois, `comunicacao-cliente` (conduta). Nunca `humanizer` em balão de conversa.",
  "",
  "ANTES DE REDIGIR: preparar_resposta(grupo) mostra o que a conta já usou no chat e o",
  "que o cliente deixou em aberto. O responder revisa o texto e recusa repetição, culpa",
  "ou desculpa repetida, dizendo o que trocar; mande 2-3 `candidatos` e o código escolhe.",
  "PREÇO/PRAZO/GARANTIA: só do catálogo — preparar_resposta devolve `catalogo` com os itens",
  "relevantes prontos. Sem item ou com 'consultar', diga que vai confirmar; nunca chute.",
  "",
  "MODO POR CHAT (estado_triagem / definir_modo): em 'confirmar' (default) MOSTRE o texto",
  "e espere o OK do operador antes de enviar. É convenção, não trava: não burle.",
  "",
"ENTREGA: responder devolve um TICKET; a msg sai depois, com latência humana. status_envio",
  "acompanha; cancelar_envio cancela (se o operador disser 'cancela', chame NA HORA).",
  "'Entrega interrompida' no plantão: releia o chat e responda de novo. Em grupo, só quem a",
  "resposta atende interrompe (o citado em `citar`, ou o último cliente que falou). `urgencia: 'agora'`",
  "só quando o cliente espera um ok. Depois de cancelar ou interromper, ler_mensagens antes.",
  "Passe `tempo_humano_s` (quanto uma pessoa levaria): o código atrasa só uma fração disso.",
].join("\n");

const NOMES_CONTAS =
  CONTAS.length > 3
    ? `${CONTAS.slice(0, 3).map((c) => c.nome).join(", ")} e mais ${CONTAS.length - 3}`
    : CONTAS.map((c) => c.nome).join(", ");

const INSTRUCTIONS =
  CONTAS.length > 1
    ? [
        `CONTAS: ${CONTAS.length} WhatsApps (${NOMES_CONTAS}). Toda ferramenta`,
        `aceita \`conta\` (padrão "${CONTAS[0].nome}"). Slugs e chats são de cada conta: responda na`,
        "conta em que o chat está.",
        "",
        INSTRUCTIONS_BASE,
      ].join("\n")
    : INSTRUCTIONS_BASE;

/**
 * MCP server local sobre os dados do coletor de WhatsApp.
 * Reaproveita as mesmas libs do painel (lib/data, lib/config, lib/transcribe).
 * Comunica via stdio — só roda quando o cliente (Claude) chama uma ferramenta.
 */
const server = new McpServer(
  {
    name: "whatsapp-collector",
    version: "0.1.0",
  },
  { instructions: INSTRUCTIONS },
);

/**
 * Com mais de uma conta configurada (`lib/contas.ts`), toda ferramenta ganha o parâmetro
 * opcional `conta` e roda com aquela conta ativa: o acesso à nuvem lê dela. Com uma conta
 * só, nada muda no schema.
 */
if (CONTAS.length > 1) {
  const nomes = CONTAS.map((c) => c.nome) as [string, ...string[]];
  const original = server.registerTool.bind(server) as (...args: unknown[]) => unknown;
  type Config = { inputSchema?: Record<string, unknown> } & Record<string, unknown>;
  type Handler = (args: Record<string, unknown>, extra: unknown) => unknown;
  (server as unknown as { registerTool: (...args: unknown[]) => unknown }).registerTool = (...args: unknown[]) => {
    const [nome, config, handler] = args as [unknown, Config, Handler];
    const inputSchema = {
      ...(config.inputSchema ?? {}),
      conta: z
        .enum(nomes)
        .optional()
        .describe(`Qual WhatsApp usar (${nomes.join(", ")}). Sem isso, "${nomes[0]}".`),
    };
    const comContaHandler = (args: Record<string, unknown>, extra: unknown) => {
      const { conta, ...resto } = (args ?? {}) as Record<string, unknown> & { conta?: string };
      return comConta(conta, () => handler(resto, extra));
    };
return original(nome, { ...config, inputSchema }, comContaHandler);
  };
}

/**
 * Registro único das ferramentas: todo registro ganha `title` legível e
 * annotations honestas (leitura pura, destrutivo, idempotente) para o cliente
 * MCP mostrar nome amigável e não repetir chamadas sem querer.
 */
const TITULOS_TOOL: Record<string, string> = {
  listar_grupos: "Listar conversas",
  ler_mensagens: "Ler mensagens",
  buscar: "Buscar nas mensagens",
  transcrever: "Transcrever áudio",
  resumo_do_dia: "Resumo do dia",
  ver_imagem: "Ver imagem",
  ver_video: "Ver vídeo",
  assistir_video: "Assistir vídeo",
  ler_documento: "Ler documento",
  listar_contatos: "Listar contatos",
  preparar_resposta: "Preparar resposta",
  revisar_texto: "Revisar texto",
  responder: "Responder no WhatsApp",
  responder_midia: "Enviar mídia",
  cancelar_envio: "Cancelar envio",
  liberar_anti_flood: "Liberar envio bloqueado",
  status_envio: "Status do envio",
  editar_mensagem: "Editar mensagem enviada",
  reagir: "Reagir a mensagem",
  editar_perfil: "Editar perfil",
  marcar_resolvido: "Marcar como resolvida",
  silenciar_grupo: "Silenciar conversa",
  anotar: "Anotar na conversa",
  ler_notas: "Ler anotações",
  alertar_chat: "Avisar de mensagem nova",
  definir_modo: "Definir modo de envio",
  novidades: "Novidades desde a última leitura",
  etiquetar: "Etiquetar conversa",
  caixa_de_entrada: "Caixa de entrada",
  estado_triagem: "Estado da triagem",
  agenda_ver: "Ver agenda",
  agenda_marcar: "Marcar na agenda",
  agenda_editar: "Editar evento",
  agenda_apagar: "Apagar evento",
  gerar_voz: "Gerar áudio",
};

/** Ferramentas que só leem: chamá-las de novo não muda o estado de ninguém. */
const TOOLS_LEITURA = new Set([
  "listar_grupos",
  "ler_mensagens",
  "buscar",
  "resumo_do_dia",
  "ver_imagem",
  "ver_video",
  "assistir_video",
  "ler_documento",
  "listar_contatos",
  "preparar_resposta",
  "revisar_texto",
  "status_envio",
  "ler_notas",
  // "novidades" fora de propósito: por padrão ela avança o checkpoint (escreve).
  "caixa_de_entrada",
  "estado_triagem",
  "agenda_ver",
]);

/** Repetir a chamada com os mesmos argumentos chega ao mesmo estado final. */
const TOOLS_IDEMPOTENTES = new Set([
  "definir_modo",
  "marcar_resolvido",
  "reagir",
  "alertar_chat",
  "etiquetar",
  "silenciar_grupo",
  "liberar_anti_flood",
  // "transcrever" fora de propósito: sem ids, cada chamada avança o próximo lote.
]);

/** Apagam/desfazem algo já feito ou enviam ao cliente: o cliente deve pedir confirmação. */
const TOOLS_DESTRUTIVAS = new Set([
  "agenda_apagar",
  "cancelar_envio",
  "editar_mensagem",
  "responder",
  "responder_midia",
  "editar_perfil",
  "agenda_editar",
]);

// biome-ignore lint/suspicious/noExplicitAny: wrapper único; a inferência fina por tool fica no SDK dentro dele
function registrarTool(
  nome: string,
  config: { title?: string; description?: string; inputSchema?: Record<string, unknown>; annotations?: Record<string, unknown> },
  // biome-ignore lint/suspicious/noExplicitAny: idem
  handler: (args: any, extra: any) => any,
) {
return server.registerTool(
    nome,
    {
      ...config,
      inputSchema: {
        ...(config.inputSchema ?? {}),
        linha: z
          .string()
          .optional()
          .describe(
            "Linha de WhatsApp quando o painel tem mais de uma (id, ex.: oficina). Sem isso, a linha padrão; " +
              "ou use a chave completa no grupo (oficina--dm-…): slug puro igual nas duas linhas é erro listando as chaves.",
          ),
      },
      title: config.title ?? TITULOS_TOOL[nome] ?? nome,
      annotations: {
        ...(TOOLS_LEITURA.has(nome) ? { readOnlyHint: true } : {}),
        ...(TOOLS_IDEMPOTENTES.has(nome) ? { idempotentHint: true } : {}),
        ...(TOOLS_DESTRUTIVAS.has(nome) ? { destructiveHint: true } : {}),
        ...config.annotations,
      },
    } as never,
    // Configuração de contas inválida com o modo REMOTO pretendido (WAC_MCP_REMOTE=1):
    // a tool falha nomeando a causa (WAC_CLOUD_URL/WAC_CONTAS) em vez de concluir que a
    // linha não tem conversas. Sem a flag, o modo é local de propósito e a env de nuvem
    // quebrada não trava tool nenhuma — ela nem seria usada.
    (async (args: unknown, extra: unknown) => {
      const erro = process.env.WAC_MCP_REMOTE === '1' ? erroDeContas() : null;
      if (erro) {
        return fail(
          `configuração de contas inválida: ${erro}. Corrija WAC_CLOUD_URL/WAC_CONTAS — ` +
            `não é que a linha não tenha conversas, a configuração está errada.`,
        );
      }
      const { linha, ...resto } = (args ?? {}) as Record<string, unknown> & { linha?: unknown };
      return linhaDoPedido.run(typeof linha === "string" && linha ? linha : undefined, () =>
        handler(resto as never, extra),
      );
    }) as never,
  );
}

function text(value: unknown) {
  const body = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: "text" as const, text: body }] };
}

function fail(message: string) {
  return { content: [{ type: "text" as const, text: `Erro: ${message}` }], isError: true };
}

function falhaEnvio(erro: unknown) {
  if (!(erro instanceof ErroAntiFlood)) {
    return fail(erro instanceof Error ? erro.message : "coletor offline?");
  }
  const conta = CONTAS.length > 1 ? contaAtiva()?.nome : undefined;
  const feedback = { ...erro.feedback };
  if (conta && feedback.ler && feedback.liberar) {
    feedback.ler = { ...feedback.ler, args: { ...feedback.ler.args, conta } };
    feedback.liberar = { ...feedback.liberar, args: { ...feedback.liberar.args, conta } };
  }
  const resposta = { ok: false, error: erro.message, anti_flood: feedback };
  return { ...text(resposta), structuredContent: resposta, isError: true };
}

/**
 * Retorno padronizado das tools de ESCRITA (responder, marcar_resolvido, etc.).
 * Antes elas devolviam só uma frase PT, enquanto as de leitura devolviam JSON —
 * difícil de encadear ("enviei → agora marca resolvido"). Agora devolve
 * `{ ok: true, ...campos, msg }`: campos estáveis pra encadear + a frase amigável
 * em `msg`. `text()` já serializa o objeto.
 */
function ok(fields: Record<string, unknown>, msg: string) {
  return text({ ok: true, ...fields, msg });
}

registrarTool(
  "listar_grupos",
  {
    description:
      "Lista os chats coletados, grupos e DMs (slug, nome, nº de mensagens, data da última), mais os grupos monitorados " +
      "e os renomeados. Comece por aqui: o slug é o identificador que as outras ferramentas pedem. A conta pode ter " +
      "milhares de chats: passe `busca` (pedaço do nome ou do slug) e/ou `limite` (default 100). A resposta traz `total`, " +
      "`mostrados` e `truncado`. Pra achar uma pessoa por nome ou número, use 'listar_contatos'.",
    inputSchema: {
      busca: z
        .string()
        .optional()
        .describe("pedaço do nome ou do slug do chat; ignora acento e caixa (ex.: 'familia acao')"),
      limite: z.number().int().positive().max(500).optional().describe("máximo de chats (default 100)"),
    },
  },
async ({ busca, limite }) => {
    try {
      const grupos = await dsListGroups();
      const config = await dsGroupsConfig();
      const filtrados = filtrarGrupos(grupos, busca, limite ?? 100);
      // Grupo renomeado: o nome atual não bate mais com o slug do diretório.
      // Avisa pro agente continuar usando o slug estável (o histórico está lá).
      const renomeados = config
        .filter((g) => g.slug && slugify(g.name) !== g.slug)
        .map((g) => ({ slug: g.slug, nome_atual: g.name }));
const notaLocal = notaModoLocal({ nuvemConfigurada: cloudEnabled(), chats: grupos.length, dataDir: DATA_DIR });
      const notas = [
        ...(filtrados.truncado ? ["lista truncada: passe `busca` ou aumente `limite` pra ver o resto"] : []),
        ...(renomeados.length ? ["grupos renomeados: use o `slug` (estável); o nome mudou mas o histórico segue no mesmo diretório"] : []),
        ...(notaLocal ? [notaLocal] : []),
      ];
      return text({
        total: filtrados.total,
        mostrados: filtrados.mostrados.length,
        ...(filtrados.truncado ? { truncado: true } : {}),
        grupos: filtrados.mostrados,
        monitorados: config.filter((g) => g.watch).map((g) => g.name),
        ...(renomeados.length ? { renomeados } : {}),
        ...(notas.length ? { nota: notas.join(" ") } : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao listar grupos");
    }
  },
);

registrarTool(
  "ler_mensagens",
  {
    description:
      "Lê o histórico de UM chat, grupo ou DM (texto + transcrições já feitas). Pra 'quem está esperando' em todos os chats use " +
      "'caixa_de_entrada'; o que chegou desde a última checagem nos chats com alerta, 'novidades'; um dia inteiro pra resumir, " +
      "'resumo_do_dia'; achar um termo, 'buscar'. Default: as 50 mais recentes (passe 'limite' maior pra ir além) — " +
      "evita despejar o grupo inteiro quando você só quer o contexto recente. Com 'desde': as 'limite' primeiras " +
      "a partir dessa data, em ordem cronológica (desde=X, limite=N = as N msgs em/após X, podendo passar de N pra não cortar " +
      "msgs com o mesmo horário; pra ler em volta de um " +
      "resultado de 'buscar', use desde = o timestamp dele). Se truncar, o retorno traz `truncado` e `nota` com como continuar. " +
      "Cada msg traz `timestamp` (UTC) e `hora_brt` (hora de Brasília já convertida) — use a hora_brt " +
      "pra falar de horário com o operador, NÃO leia o UTC como se fosse local. Mídia com texto junto traz " +
      "esse texto em `legenda` (descreve a mídia), não em `texto` (que é msg de texto solta) — assim você " +
      "sabe que a legenda se refere ÀQUELE vídeo/imagem, e não confunde com um texto enviado depois. " +
      "Mensagens coladas do mesmo remetente (rajada: vídeo+texto+áudio numa tacada) compartilham um " +
      "`rajada` (id) — trate-as como um bloco do mesmo assunto, não itens soltos.",
    inputSchema: {
      grupo: z
        .string()
        .describe(
          "slug do grupo (de listar_grupos) OU de uma DM: `dm-<55DDDnúmero>` (o número que você já tem, " +
            "só dígitos) ou o jid. Telefone e LID da mesma pessoa são fundidos na leitura.",
        ),
      desde: z.string().optional().describe("ISO date/datetime; só mensagens a partir daí (inclusive)"),
      limite: z
        .number()
        .int()
        .positive()
        .optional()
        .describe(
          "máximo de mensagens. Sem 'desde': as mais recentes (default 50). Com 'desde': as primeiras a partir dele, em ordem cronológica",
        ),
    },
  },
  async ({ grupo, desde, limite }) => {
    try {
      const desdeIso = desde === undefined ? undefined : dataIsoUtc(desde);
      if (desde !== undefined && desdeIso === null) return fail("desde precisa ser uma data ISO");
      // Canonicaliza: se o agente passou nome/jid/slug-do-nome-novo de um grupo
      // renomeado, lê do diretório estável em vez de falhar num dir vazio.
      const { slug, nota_slug } = await slugDeChat(grupo);
      const notaRename = nota_slug ? { nota_slug } : {};
      const conversa = await mensagensDaConversa(slug);
      const totalGrupo = conversa.msgs.length;
      const notaFusao =
        conversa.slugs.length > 1
          ? { nota_fusao: `DM lida de ${conversa.slugs.length} slugs da mesma pessoa: ${conversa.slugs.join(", ")}` }
          : {};
      // Sem filtro: últimas 50. Com desde: as `limite` primeiras a partir de desde.
      const recorte = recortarMensagens(conversa.msgs, { desde: desdeIso ?? undefined, limite });
      const msgs = recorte.msgs;
      const c = await contacts();
      ultimaLeitura.set(slug, Date.now());
      return text({
        grupo: slug,
        ...notaRename,
        ...notaFusao,
        total: msgs.length,
        ...continuacaoDoRecorte(recorte, { desde: desdeIso ?? undefined, totalGrupo }),
        // marcarRajadas agrupa msgs coladas do mesmo remetente (vídeo+texto+áudio
        // numa tacada só ganham o mesmo `rajada` — a IA não mistura assuntos).
        mensagens: marcarRajadas(msgs.map((m) => compact(m, c))),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler mensagens");
    }
  },
);

registrarTool(
  "buscar",
  {
    description:
      "Busca um texto nas mensagens e transcrições (case and accent insensitive). Sem 'grupo', procura em todos. Retorna os trechos " +
      "que casam (mais recentes primeiro), limitado a 'limite' (default 50) pra não estourar — se " +
      "truncar, o retorno avisa em 'truncado'. Pra ler a conversa a partir de um resultado, use 'ler_mensagens' com " +
      "'desde' = o timestamp do resultado e 'limite' (devolve as msgs dali pra frente, em ordem cronológica, " +
      "começando pelo resultado).",
    inputSchema: {
      texto: z
        .string()
        .refine((s) => normalizarBusca(s.trim()).length > 0, {
          message: "termo de busca não pode ser vazio",
        })
        .describe("termo a procurar (case and accent insensitive)"),
      grupo: z.string().optional().describe("slug para restringir a um grupo"),
      limite: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("máx. de resultados (default 50); evita varrer todos os grupos e estourar"),
    },
  },
  async ({ texto, grupo, limite }) => {
    try {
      const alvo = normalizarBusca(texto.trim());
      if (!alvo) return fail("termo de busca não pode ser vazio");
      const teto = limite ?? 50;
      const c = await contacts();
      const resolvido = grupo ? await slugDeChat(grupo) : undefined;
      const registro = await dsLinhas().catch(() => undefined);
      const pedida = linhaDoPedido.getStore();
      const todas = resolvido
        ? [resolvido.slug]
        : (await dsListGroups())
            .map((g) => g.chave ?? (registro && g.linha ? chaveDe(g.linha, g.slug, registro) : g.slug))
            .filter((ch) => !pedida || separarChave(ch, registro).linha === pedida);
      const slugs = todas;
      const hits: Array<{ grupo: string; ts: string } & ReturnType<typeof compact>> = [];
      for (const slug of slugs) {
        const msgs = resolvido ? (await mensagensDaConversa(slug)).msgs : await dsGroupMessages(slug);
        for (const m of msgs) {
          if (casaMensagemBusca(m, alvo)) hits.push({ grupo: slug, ts: m.timestamp, ...compact(m, c) });
        }
      }
      // Mais recentes primeiro, depois aplica o teto.
      hits.sort((a, b) => (a.ts < b.ts ? 1 : -1));
      const total = hits.length;
      const resultados = hits.slice(0, teto).map(({ ts: _ts, ...r }) => r);
      return text({
        termo: texto,
        ...(resolvido?.nota_slug ? { nota_slug: resolvido.nota_slug } : {}),
        encontrados: total,
        resultados,
        ...(total > teto ? { truncado: `mostrando ${teto} de ${total}; refine o termo ou passe limite` } : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha na busca");
    }
  },
);

registrarTool(
  "transcrever",
  {
    description:
      "Transcreve áudio/vídeo (MLX local, large-v3) e devolve o texto; reusa cache. " +
      "UMA mídia específica: passe `mediaPath` (campo 'midia' de ler_mensagens) OU `id` (campo 'id' " +
      "da mensagem) — os dois funcionam; qualquer outro nome de parâmetro é ignorado. " +
      "SEM os dois: transcreve um lote dos pendentes do grupo (até 8 NOVOS por chamada; o que já " +
      "tem transcrição não ocupa vaga e vem em `em_cache`; os que só estão na nuvem baixam em " +
      "paralelo). Se sobrar além do teto, o retorno traz `restantes` — chame de novo e o lote AVANÇA. " +
      "Em modo remoto a transcrição é publicada na nuvem, então ler_mensagens passa a trazer `transcricao`.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo"),
      mediaPath: z
        .string()
        .optional()
        .describe("mediaPath relativo (campo 'midia') de UMA mídia"),
      id: z
        .string()
        .optional()
        .describe("id da mensagem (campo 'id' de ler_mensagens) de UMA mídia — alternativa ao mediaPath"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath, id }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const nota = nota_slug ? { nota_slug } : {};
      if (!mediaPath && id) {
        const r = mediaPathPorId((await mensagensDaConversa(grupo)).msgs, id);
        if (!r.ok) return fail(r.motivo);
        mediaPath = r.mediaPath;
      }
      if (mediaPath) {
        const t = await transcribe(grupo, mediaPath);
        return nota_slug
          ? { content: [{ type: "text" as const, text: t }, { type: "text" as const, text: nota_slug }] }
          : text(t);
      }
      // Sem mediaPath: lote dos pendentes LOCAIS, com teto (absorve o antigo
      // transcrever_lote). Pula os que só estão na nuvem e limita por chamada pra
      // não pendurar a chamada baixando/transcrevendo dezenas em série.
      const pend = pendingMedia((await mensagensDaConversa(grupo)).msgs);
      if (!pend.length)
        return text({
          ...nota,
          pendentes: 0,
          transcritos: 0,
          textos: [],
          nota: "Nenhum áudio/vídeo pendente de transcrição.",
        });
      const { textos, restantes, emCache } = await transcribeBatch(grupo, pend);
      return text({
        ...nota,
        pendentes: pend.length,
        transcritos: textos.length,
        textos: textos.map(([midia, texto]) => ({ midia, texto })),
        ...(emCache.length
          ? { em_cache: emCache.length, nota_cache: "já transcritas antes — ler_mensagens traz o texto; não contam no lote" }
          : {}),
        ...(restantes > 0
          ? { restantes, nota: "chame de novo pra transcrever o resto (teto por chamada; o lote avança)" }
          : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha na transcrição");
    }
  },
);

registrarTool(
  "resumo_do_dia",
  {
    description:
      "Devolve TODAS as mensagens de um chat num dia (texto + transcrições, transcrevendo os áudios que faltam) pra você resumir. " +
      "Default: hoje (data em Brasília). Pras mensagens recentes sem recorte por dia, use 'ler_mensagens'.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo"),
      data: z.string().optional().describe("YYYY-MM-DD; default = hoje"),
    },
  },
  async ({ grupo: grupoPedido, data }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const dia = data === undefined ? diaBrt(Date.now()) : validarDataDia(data);
      let msgs = mensagensDoDiaBrt((await mensagensDaConversa(grupo)).msgs, dia);
      // Transcreve os áudios/vídeos LOCAIS do dia que faltam (modelo morno, com
      // teto — não pendura a chamada nos que só estão na nuvem nem em lotes grandes).
      const pend = pendingMedia(msgs);
      let restantes = 0;
      if (pend.length) {
        const r = await transcribeBatch(grupo, pend);
        restantes = r.restantes;
        msgs = mensagensDoDiaBrt((await mensagensDaConversa(grupo)).msgs, dia);
      }
      const c = await contacts();
      return text({
        grupo: grupoPedido,
        ...(nota_slug ? { nota_slug } : {}),
        dia,
        ...(restantes > 0
          ? { faltam_transcrever: restantes, nota: "rode resumo_do_dia de novo pra transcrever mais" }
          : {}),
        total: msgs.length,
        mensagens: msgs.map((m) => compact(m, c)),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao montar o dia");
    }
  },
);

const IMAGE_MIME: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

registrarTool(
  "ver_imagem",
  {
    description:
      "Mostra de fato uma imagem (print/screenshot/sticker) de um grupo para a IA enxergar. Use quando precisar entender o conteúdo visual — ex.: print de um bug que o cliente mandou. " +
      "Sem mediaPath, mostra a ÚLTIMA imagem/figurinha do grupo (atalho pra 'vê a imagem que acabou de chegar', sem precisar de ler_mensagens antes).",
    inputSchema: {
      grupo: z.string().describe("slug do grupo"),
      mediaPath: z
        .string()
        .optional()
        .describe("mediaPath da mensagem (campo 'midia'); ausente = última imagem/figurinha do grupo"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["image", "sticker"]);
      if ("erro" in r) return fail(r.erro);
      const buf = await readFile(await ensureLocalMedia(r.path));
      const mimeType = IMAGE_MIME[extname(r.path).toLowerCase()] ?? "image/jpeg";
      return {
        content: conteudoDeMidia(
          [{ type: "image" as const, data: buf.toString("base64"), mimeType }],
          r,
          nota_slug,
        ),
      };
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler imagem");
    }
  },
);

const pexec = promisify(execFile);

/** Amostra até `count` frames de um vídeo/GIF (via ffmpeg) e devolve como JPEGs base64. */
async function sampleVideoFrames(absPath: string, count: number): Promise<string[]> {
  let duration = 0;
  try {
    const { stdout } = await pexec("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=nw=1:nk=1",
      absPath,
    ]);
    duration = Number.parseFloat(stdout.trim()) || 0;
  } catch {
    duration = 0;
  }
  const dir = await mkdtemp(join(tmpdir(), "wac-frames-"));
  try {
    const frames: string[] = [];
    const n = Math.max(1, count);
    for (let i = 0; i < n; i++) {
      const t = duration > 0 ? (duration * (i + 0.5)) / n : 0;
      const out = join(dir, `f${i}.jpg`);
      try {
        await pexec("ffmpeg", [
          "-ss",
          t.toFixed(3),
          "-i",
          absPath,
          "-frames:v",
          "1",
          "-q:v",
          "3",
          "-y",
          out,
        ]);
        frames.push((await readFile(out)).toString("base64"));
      } catch {
        // frame específico falhou; segue para o próximo
      }
    }
    return frames;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

registrarTool(
  "ver_video",
  {
    description:
      "Tira alguns quadros (imagens paradas) de um vídeo ou GIF do chat, sem áudio e sem custo (ffmpeg local). " +
      "Use pra GIF/meme ou pra uma olhada rápida no visual. Não ouve nada: pra entender o que é mostrado E falado " +
      "(ex.: cliente gravando um erro na tela) use 'assistir_video' (pago); pra só a fala, 'transcrever'. " +
      "Sem mediaPath, usa o ÚLTIMO vídeo/GIF do grupo.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo"),
      mediaPath: z
        .string()
        .optional()
        .describe("mediaPath da mensagem (campo 'midia'); ausente = último vídeo/GIF do grupo"),
      frames: z
        .number()
        .int()
        .min(1)
        .max(8)
        .optional()
        .describe("nº de frames a amostrar (default 3)"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath, frames }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["video", "gif"]);
      if ("erro" in r) return fail(r.erro);
      const imgs = await sampleVideoFrames(await ensureLocalMedia(r.path), frames ?? 3);
      if (!imgs.length) return fail("não consegui extrair frames (ffmpeg disponível?)");
      return {
        content: conteudoDeMidia(
          imgs.map((data) => ({ type: "image" as const, data, mimeType: "image/jpeg" })),
          r,
          nota_slug,
        ),
      };
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler vídeo");
    }
  },
);

registrarTool(
  "assistir_video",
  {
    description:
      "Assiste um vídeo inteiro com o Gemini (imagem e áudio juntos) e devolve o que aparece e o que é falado, com tempos MM:SS. " +
      "Diferente de 'ver_video', que só tira quadros sem som. " +
      "Use quando o conteúdo do vídeo importa: cliente mostrando erro na tela, explicando algo em vídeo, ou mandando LINK " +
      "de vídeo (YouTube, Instagram, TikTok). Custa ~US$ 0,03–0,05 por minuto de vídeo (OpenRouter): chame sob demanda, nunca em " +
      "lote. GIF/meme ou só uma olhada rápida: prefira 'ver_video' (grátis). " +
      "Vídeo do chat: `grupo` + `id` (campo 'id' de ler_mensagens) ou `mediaPath`; sem os dois, o ÚLTIMO vídeo do grupo. " +
      "Link: `url` (grupo opcional). `pergunta` foca a resposta. Teto: 20 min de vídeo.",
    inputSchema: {
      grupo: z.string().optional().describe("slug do grupo (obrigatório quando não há url)"),
      id: z.string().optional().describe("id da mensagem de vídeo (campo 'id' de ler_mensagens)"),
      mediaPath: z.string().optional().describe("mediaPath do vídeo (campo 'midia')"),
      url: z.string().optional().describe("link do vídeo (YouTube, Instagram, TikTok…) em vez de um anexo do chat"),
      pergunta: z.string().optional().describe("o que você quer saber do vídeo; ausente = descrição completa"),
    },
  },
  async ({ grupo: grupoPedido, id, mediaPath, url, pergunta }) => {
    try {
      if (url) {
        const r = await assistirVideo({ url: url.trim(), pergunta });
        await anotarSaude("video", null);
        return text({ fonte: r.fonte, url, modelo: r.modelo, custo_usd: r.custoUsd, resposta: r.texto });
      }
      if (!grupoPedido) return fail("passe `grupo` (vídeo do chat) ou `url` (link de vídeo)");
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const nota = nota_slug ? { nota_slug } : {};
      if (!mediaPath && id) {
        const p = mediaPathPorId((await mensagensDaConversa(grupo)).msgs, id);
        if (!p.ok) return fail(p.motivo);
        mediaPath = p.mediaPath;
      }
      const m = await resolverMidia(grupo, mediaPath, ["video", "gif"]);
      if ("erro" in m) return fail(m.erro);
      const r = await assistirVideo({ arquivo: await ensureLocalMedia(m.path), pergunta });
      await anotarSaude("video", null);
      return text({ ...nota, fonte: "anexo do chat", midia: m.path, modelo: r.modelo, custo_usd: r.custoUsd, resposta: r.texto });
    } catch (e) {
      const msg = e instanceof Error ? e.message : "falha ao assistir o vídeo";
      // Vídeo longo demais ou link inválido é problema do pedido, não do serviço.
      if (/OpenRouter|OPENROUTER_API_KEY|9router|IA desligada|Gemini|timeout|aborted|fetch failed/i.test(msg)) await anotarSaude("video", msg);
      return fail(msg);
    }
  },
);

registrarTool(
  "ler_documento",
  {
    description:
      "Lê o conteúdo de texto de um documento que o cliente mandou (PDF, .docx, .txt, .csv...). Use quando precisar entender o que diz um arquivo recebido — ex.: contrato, orçamento, planilha exportada. " +
      "Se vier 'note' avisando que não há texto extraível (PDF escaneado), tente 'ver_imagem' no mesmo arquivo. " +
      "Sem mediaPath, lê o ÚLTIMO documento do grupo.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo"),
      mediaPath: z
        .string()
        .optional()
        .describe("mediaPath da mensagem (campo 'midia'); ausente = último documento do grupo"),
    },
  },
  async ({ grupo: grupoPedido, mediaPath }) => {
    try {
      const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
      const r = await resolverMidia(grupo, mediaPath, ["document"]);
      if ("erro" in r) return fail(r.erro);
      const doc = await extractDocumentText(r.path);
      return text(nota_slug ? { nota_slug, ...doc } : doc);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler documento");
    }
  },
);

registrarTool(
  "listar_contatos",
  {
    description:
      "Acha QUEM é quem: nome, papel (me = você, team = seu time, client = cliente), jid de DM e o " +
      "slug da DM pronto pra ler_mensagens. Telefone e LID da mesma pessoa vêm numa linha só. " +
      "PASSE `busca` (pedaço do nome ou o número, com ou sem formatação/nono dígito) — a conta pode ter " +
      "milhares de contatos e sem filtro só vêm os 100 primeiros. Se você JÁ TEM o número, nem precisa: " +
      "a DM é o slug `dm-<55DDDnúmero>` direto em ler_mensagens/responder.",
    inputSchema: {
      busca: z.string().optional().describe("pedaço do nome ou número (ex.: 'ana', '+55 11 98765-4321')"),
      limite: z.number().int().positive().max(500).optional().describe("máximo de pessoas (default 100)"),
    },
  },
  async ({ busca, limite }) => {
    try {
      const c = await contacts();
      const linhas = [...c.names.entries()].map(([id, nome]) => ({
        id,
        nome,
        papel: roleOf(c, id),
        // jid de DM pra usar no 'responder', resolvido pelo sidecar (LID→telefone).
        dmJid: sendableDmJid(c, id),
      }));
      const r = filtrarContatos(linhas, busca, limite ?? 100);
      return text({
        total: r.total,
        mostrados: r.mostrados.length,
        ...(r.truncado ? { truncado: true, nota: "passe `busca` (nome ou número) pra achar alguém específico" } : {}),
        contatos: r.mostrados,
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao listar contatos");
    }
  },
);

/**
 * Resolve o destino de envio a partir de `grupo`:
 *  - jid `@g.us`           → grupo, direto;
 *  - DM (jid c/ @, ou número/LID puro) → SEMPRE re-resolve o user-part pelo sidecar
 *    via `sendableDmJid`, pra um LID (ex.: `212...@s.whatsapp.net`) virar o telefone
 *    real em vez de destino inexistente (a antiga causa das "mensagens fantasma");
 *  - senão                 → nome/id de grupo em groups.config.json.
 */
async function resolveDestino(
  grupo: string,
  linhaExplicita?: string,
): Promise<{ jid: string | null; label: string; slug?: string; linha?: string }> {
  const g = grupo.trim();
  const registro = await dsLinhas().catch(() => undefined);
  const padraoId = registro ? idDaLinhaPadrao(registro) : "principal";
  const ativas = registro ? linhasAtivas(registro) : [];
  const pedida = linhaExplicita ?? linhaDoPedido.getStore();
  const validarLinha = (id?: string): string => {
    if (!id) return padraoId;
    const rec = registro ? linhaPorId(id, registro) : undefined;
    if (registro && (!rec || !rec.ativa)) {
      throw new Error(
        `linha desconhecida ou desativada: "${id}" (linhas ativas: ${ativas.map((l) => l.id).join(", ") || padraoId})`,
      );
    }
    return id;
  };
  const mkChave = (linhaId: string, puro: string) => (registro ? chaveDe(linhaId, puro, registro) : puro);

  // Chave completa conhecida (`oficina--dm-…`): a linha vem da chave.
  if (g.includes("--")) {
    const prefixo = g.slice(0, g.indexOf("--"));
    if (registro && (prefixo === padraoId || linhaPorId(prefixo, registro))) {
      const linhaId = prefixo;
      if (pedida && validarLinha(pedida) !== linhaId) {
        throw new Error(`a chave é da linha ${linhaId}, não da linha ${validarLinha(pedida)}`);
      }
      const puro = separarChave(g, registro).slug;
      const dm = /^dm-(\d+)$/.exec(puro);
      if (dm?.[1]) {
        const jid = sendableDmJid(await dsContactsDaLinha(linhaId), dm[1]);
        if (!jid) return { jid: null, label: g, linha: linhaId };
        const puroCanonico = jid.endsWith("@s.whatsapp.net") ? `dm-${numberFromJid(jid)}` : puro;
        return { jid, label: jid, slug: mkChave(linhaId, puroCanonico), linha: linhaId };
      }
      const match = matchGrupo(puro, await dsGroupsConfig(linhaId));
      return match
        ? { jid: match.id, label: match.name, slug: mkChave(linhaId, canonicalSlug(match)), linha: linhaId }
        : { jid: null, label: g, linha: linhaId };
    }
  }

  if (g.endsWith("@g.us")) {
    const candidatas = pedida ? [validarLinha(pedida)] : ativas.length ? ativas.map((l) => l.id) : [padraoId];
    for (const linhaId of candidatas) {
      const match = matchGrupo(g, await dsGroupsConfig(linhaId));
      if (match) return { jid: g, label: match.name, slug: mkChave(linhaId, canonicalSlug(match)), linha: linhaId };
    }
    return { jid: g, label: g, linha: linhaParamPadrao(pedida, padraoId) };
  }
  // Slug de DM (`dm-<telefone>` ou `dm-<lid>`): resolve pelo sidecar DA LINHA;
  // o slug canônico (perfil/typos/modo) é o do telefone quando ele é conhecido.
  const dm = /^dm-(\d+)$/.exec(g);
  if (dm?.[1]) {
    const linhaId = validarLinha(pedida);
    const jid = sendableDmJid(await dsContactsDaLinha(linhaId), dm[1]);
    if (!jid) return { jid: null, label: g, linha: linhaId };
    const puro = jid.endsWith("@s.whatsapp.net") ? `dm-${numberFromJid(jid)}` : g;
    return { jid, label: jid, slug: mkChave(linhaId, puro), linha: linhaId };
  }
  if (g.includes("@") || /^\d{8,}$/.test(g)) {
    const linhaId = validarLinha(pedida);
    const userPart = numberFromJid(g);
    const jid = sendableDmJid(await dsContactsDaLinha(linhaId), userPart);
    if (!jid) return { jid: null, label: g, linha: linhaId };
    // Mesma regra do ramo `dm-<n>`: pasta real é `dm-<telefone>` (ou o handle
    // quando só o LID é conhecido). Sem isso, `reagir`/`contextoDoChat` caem
    // no slugify do jid (`5511...-s-whatsapp-net`) e erram a pasta.
    return { jid, label: jid, slug: mkChave(linhaId, `dm-${numberFromJid(jid)}`), linha: linhaId };
  }
  // Grupo por nome/slug: resolve entre as linhas (ambíguo = erro listando as chaves).
  const candidatas = pedida ? [validarLinha(pedida)] : ativas.length ? ativas.map((l) => l.id) : [padraoId];
  if (!registro) {
    const match = matchGrupo(g, await dsGroupsConfig());
    return match
      ? { jid: match.id, label: match.name, slug: canonicalSlug(match) }
      : { jid: null, label: g };
  }
  const todosGrupos = await dsListGroups().catch(() => []);
  const deCadaLinha = await Promise.all(
    candidatas.map(async (linhaId) => ({
      linha: linhaId,
      grupos: await dsGroupsConfig(linhaId).catch(() => []),
      slugs: todosGrupos.filter((x) => (x.linha ?? padraoId) === linhaId).map((x) => x.slug),
    })),
  );
  const chave = resolverChaveDoGrupo(g, deCadaLinha, registro);
  const { linha: linhaId, slug: puro } = separarChave(chave, registro);
  const match = matchGrupo(puro, await dsGroupsConfig(linhaId));
  return match
    ? { jid: match.id, label: match.name, slug: chave, linha: linhaId }
    : { jid: null, label: g, slug: chave, linha: linhaId };
}

/** Linha-dona de um ticket (F3): consulta o status nas linhas ativas em vez de assumir a padrão. */
async function linhaDonaDoTicket(ticket: string): Promise<string | undefined> {
  const registro = await dsLinhas().catch(() => undefined);
  const candidatas = registro ? linhasAtivas(registro).map((l) => l.id) : ["principal"];
  for (const linhaId of candidatas) {
    const e = await dsStatusEntrega({ ticket, linha: linhaId }).catch(() => null);
    if (e) return linhaId;
  }
  return undefined;
}

function linhaParamPadrao(pedida: string | undefined, padraoId: string): string {
  return pedida ?? padraoId;
}

registrarTool(
  "preparar_resposta",
  {
    description:
      "Passo 1 de 2 do envio: chame ANTES de escrever qualquer mensagem pra um chat (não recebe texto). Devolve o que a conta já usou nas últimas 5 mensagens " +
      "ali (aberturas, verbos, pontuação, tamanhos), o estado da conversa (ativa/fria, o que o cliente deixou em " +
      "aberto, se o operador já respondeu na mão), `trava_autonoma` quando houver e `instrucoes` pra variar. " +
      "No autônomo, o sistema revisa menções ambíguas à IA pelo contexto. Se houver trava de identidade, siga o retorno antes de redigir. Escreva seguindo as " +
      "instruções; o `responder` revisa e recusa o que estourar. Pra conferir um rascunho já escrito, use 'revisar_texto'. " +
      "Devolve também `catalogo` (itens de preço/serviço relevantes + regra: preço, prazo e garantia só do catálogo; sem item, diga que vai confirmar).",
    inputSchema: { grupo: z.string().describe("slug, nome exato ou jid do chat") },
  },
  async ({ grupo }) => {
    try {
      const { slug, label, jid, ctx, modo, historico, trava, linha } = await contextoDoChat(grupo);
      const estilo = resumirEstilo(ctx.ultimasMinhas, ctx.baseline);
      const travaIdentidade = trava?.regra === "perguntou_ia" ? trava : null;
      const postura = await avaliarPostura({ historico: travaIdentidade ? [] : historico });
      await anotarPostura(postura);
      if (postura.aviso) process.stderr.write(`[whatsapp-mcp] ${postura.aviso}\n`);
      const e = ctx.estado;
      const agora = new Date();
      const mediana = ctx.baseline.tamanhoMediana || 24;
      const instrucoes = [
        INSTRUCAO_PRIMEIRA_PESSOA,
        `tamanho: mediana do operador é ${mediana} chars (~5 palavras por balão, p75 = 51); escreva curto, só o essencial, sem explicar o que não perguntaram`,
        ...estilo.instrucoes,
      ];
      if (e.estado === "fria" && (ctx.intervaloDesdeMinhaUltima_s ?? Infinity) > 4 * 3600) instrucoes.push(`conversa fria há horas: saudação curta cabe; ${instrucaoDeSaudacao(agora)}`);
      if (e.estado === "ativa") instrucoes.push("conversa ativa: entra direto no assunto, sem saudação");
      if (e.perguntasAbertas.length) instrucoes.push(`cliente deixou ${e.perguntasAbertas.length} pergunta(s) em aberto: responde uma e, se precisar, diz quando vem o resto`);
      if (e.operadorRespondeuNaMao) instrucoes.push("o operador respondeu na mão há pouco: não repita nem responda por cima");
      if (e.rajadaDoClienteEmAndamento) instrucoes.push("o cliente ainda está mandando: espera a rajada terminar antes de responder");
      for (const a of postura.alertas) instrucoes.push(`postura, ${a}`);
      const catalogoItens = await lerCatalogo().catch(() => []);
      const catalogoRelevante = itensRelevantesPara(
        historico.map((h) => h.texto),
        catalogoItens,
      );
      if (catalogoRelevante.length) instrucoes.push(REGRA_PRECOS_IA);
      const pendente = jid ? await dsStatusEntrega({ jid, slug, linha }).catch(() => null) : null;
      const entrega_pendente =
        pendente && (pendente.estado === "agendado" || pendente.estado === "entregando") ? pendente : null;
      if (entrega_pendente) {
        instrucoes.push(
          `já existe uma entrega ${entrega_pendente.estado} pra esse chat (ticket ${entrega_pendente.ticket}, ${entrega_pendente.enviados}/${entrega_pendente.total} balões já saíram): um novo responder cancela só o que falta; não repita os que saíram`,
        );
      }
      ultimaLeitura.set(slug, Date.now());
      return text({
        destino: label,
        modo,
        agora_brt: horaBrt(agora),
        saudacao_do_horario: saudacaoDoHorario(agora),
        estado_conversa: e,
        estilo_recente: estilo,
        baseline: { origem: ctx.baseline.origem, n: ctx.baseline.n },
        entrega_pendente,
        ...(travaIdentidade ? { trava_autonoma: travaIdentidade } : {}),
        ...(postura.aviso ? { aviso_postura: postura.aviso } : {}),
        ...(postura.alertas.length ? { postura: postura.alertas } : {}),
        catalogo: {
          regra: REGRA_PRECOS_IA,
          itens: catalogoRelevante.map((i) => ({
            servico: i.servico,
            ...(i.medida ? { medida: i.medida } : {}),
            ...(i.marca ? { marca: i.marca } : {}),
            texto: textoPrecoItem(i),
          })),
        },
        instrucoes,
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : "falha ao montar o contexto");
    }
  },
);

registrarTool(
  "revisar_texto",
  {
    description:
      "Passo 2 de 2 do envio: revisa um rascunho JÁ ESCRITO, sem enviar (o contexto antes de escrever vem de 'preparar_resposta'). " +
      "Confere repetição contra as últimas mensagens do chat, dois-pontos e outros tells, " +
      "auto-incriminação, desculpa, tratamento. Devolve ok/score/hits/sugestoes. No modo 'confirmar', revise, " +
      "corrija e só então mostre o texto ao operador. O 'responder' roda esta mesma revisão ao enviar.",
    inputSchema: {
      grupo: z.string().describe("slug, nome exato ou jid do chat"),
      baloes: z.array(z.string().min(1)).min(1).max(8).describe("rascunho, um item por balão"),
    },
  },
  async ({ grupo, baloes }) => {
    try {
      const { ctx, historico } = await contextoDoChat(grupo, false);
      const lista = baloes.map((b: string) => b.trim()).filter(Boolean);
      const rev = revisar({ ...ctx, agora: new Date(), baloes: lista });
      const postura = await posturaDoRascunho(historico, lista);
      if (!postura.hits.length) return text(rev);
      return text({
        ...rev,
        ok: false,
        hits: [...rev.hits, ...postura.hits],
        sugestoes: [...new Set([...postura.hits.map((h) => h.sugestao), ...rev.sugestoes])],
        resumo: `${rev.resumo}; postura: ${postura.hits.map((h) => h.regra).join(", ")}`,
      });
    } catch (err) {
      return fail(err instanceof Error ? err.message : "falha ao revisar");
    }
  },
);

registrarTool(
  "responder",
  {
    description:
      "Envia uma mensagem de texto no WhatsApp — para um GRUPO (slug/nome/jid) ou um CONTATO em DM " +
      "(`dm-<55DDDnúmero>`). PRIMEIRO CONTATO funciona: o número NÃO precisa estar em listar_contatos nem ter " +
      "conversa anterior — passe `dm-<55DDDnúmero>` do jeito que o número veio (com ou sem o nono dígito) e o " +
      "coletor confirma no WhatsApp qual é a conta antes de enviar. Se o retorno trouxer `jid_corrigido_de`, " +
      "use o `slug_correto` dali em diante; número fora do WhatsApp é recusado com motivo, nada sai. " +
      "Primeiro contato SEMPRE passa pelo OK do operador no texto, mesmo se outros chats rodam em modo autônomo " +
      "(conduta na skill `comunicacao-cliente`). " +
      `VOZ: carregue a skill de voz do operador (${VOZ.preenchida ? `\`${VOZ.nome}\`` : "`voz-do-operador` ou a preenchida desta máquina"}) ` +
      "ANTES de redigir — ela define grafia, registro e a camada " +
      "de venda do operador, medidos no texto real dele. Depois `comunicacao-cliente` (conduta: o que " +
      "responder, três modos, erro sem se rebaixar, urgencia). " +
      "CONFIRMAÇÃO: cada chat tem um modo (definir_modo). No modo 'confirmar' (DEFAULT), você DEVE " +
      "ter mostrado o texto e recebido OK do operador antes de chamar. " +
      "No modo 'autonomo', pode enviar direto. O retorno traz o `modo` do chat. " +
      "(Isto é convenção que você respeita, não trava de código — não burle o 'confirmar'.) " +
      "BALÕES: por default o texto é fatiado em até 3 balões (parágrafos em branco = quebras " +
      "explícitas suas). Use `um_balao: true` quando a mensagem deve chegar INTEIRA num balão só — " +
      "texto coeso/técnico (changelog, lista, instruções passo a passo), ou quando o operador pedir " +
      "'manda numa mensagem só'. Quando VOCÊ já decidiu a quebra (4, 5 balões…), passe `baloes` " +
      "(lista, um item = um balão, até 8) em UMA chamada — NUNCA chame responder várias vezes pra " +
      "simular balões: cada chamada é uma entrega separada com visto/digitando. Conversa curta e " +
      "informal fica melhor em balões. " +
      "REVISÃO: antes de enviar, o texto passa por revisão (repetição contra as últimas mensagens do chat, " +
      "dois-pontos e tells, auto-incriminação, desculpa). Recusa devolve hits e sugestões; reescreva e " +
      "chame de novo. Chame preparar_resposta ANTES de redigir. " +
      "ENTREGA: devolve um TICKET na hora; a mensagem sai depois com latência humana (segundos numa " +
      "conversa ativa, minutos a horas numa fria), visto antes do digitando, digitação na velocidade do " +
      "operador. Novo responder no mesmo chat SUBSTITUI o ticket anterior. Acompanhe com status_envio; " +
      "cancelar_envio cancela. Se o plantão avisar 'Entrega interrompida', releia o chat e responda de novo. " +
      "Em grupo, só a pessoa que a resposta atende (a citada em `citar` ou, sem citar, o último cliente que " +
      "falou) adia ou interrompe; o resto do grupo conversando não segura o envio.",
    inputSchema: {
      grupo: z
        .string()
        .describe(
          "slug do grupo (o mesmo de ler_mensagens/listar_grupos), nome exato, `dm-<55DDDnúmero>` pra DM " +
            "(vale pra número novo, sem conversa anterior), OU um jid (grupo @g.us / DM " +
            "'<numero>@s.whatsapp.net'). Slug é o jeito mais seguro.",
        ),
      texto: z.string().optional().describe("mensagem a enviar (obrigatório se não passar `baloes`)"),
      baloes: z
        .array(z.string().min(1))
        .min(1)
        .max(8)
        .optional()
        .describe(
          "balões já decididos por você, na ordem (um item = um balão). Substitui `texto`/`um_balao`; " +
            "tudo sai numa entrega humanizada só.",
        ),
      um_balao: z
        .boolean()
        .optional()
        .describe(
          "true = envia o texto INTEIRO num único balão (sem fatiar), mantendo a entrega " +
            "humanizada (visto/digitando). Default false = quebra em até 3 balões.",
        ),
      candidatos: z
        .array(z.array(z.string().min(1)).min(1).max(8))
        .min(2)
        .max(3)
        .optional()
        .describe(
          "2 ou 3 versões alternativas da MESMA resposta (cada uma = lista de balões). O código revisa todas e " +
            "envia só a que menos destoa do operador. Exclusivo com texto/baloes. Use quando a mensagem " +
            "for mais que um 'ok'.",
        ),
      revisao: z
        .enum(["ignorar"])
        .optional()
        .describe(
          "'ignorar' pula APENAS o score de estilo (nunca bloqueios de tratamento/culpa). Só quando o operador " +
            "aprovou o texto exatamente assim e a revisão recusou.",
        ),
      urgencia: z
        .enum(["agora", "normal", "calma"])
        .optional()
        .describe(
          "'agora' = cliente esperando um ok (só a janela de 5 s); 'normal' (default) = latência humana pelo " +
            "estado da conversa; 'calma' = update sem pressa (força o regime frio: minutos a horas).",
        ),
      operador_pediu: OPERADOR_PEDIU,
      tempo_humano_s: z
        .number()
        .min(0)
        .max(86_400)
        .optional()
        .describe(
          "quanto uma PESSOA levaria entre ler a mensagem e mandar ESTA resposta: 'blz' = segundos; " +
            "responder depois de pensar = 1-3 min; corrigir um bug e subir = 15-30 min. Pese o clima: " +
            "cliente insistente ou grosso, estime menos. O código aplica só uma fração (teto de 4 min) e " +
            "desconta o tempo que você já gastou trabalhando; assistir/ler a mídia do cliente já entra sozinho. " +
            "Não atrasa o seu trabalho, só a entrega.",
        ),
      citar: z
        .string()
        .optional()
        .describe("id da mensagem recebida a responder (reply): o 1º balão sai citando ela"),
      aguardar: z
        .boolean()
        .optional()
        .describe(
          "true = segura a chamada até a entrega terminar (comportamento antigo; Esc cancela). " +
            "Default false: devolve o ticket na hora.",
        ),
    },
  },
  async (
    {
      grupo,
      texto: textoArg,
      baloes,
      um_balao,
      candidatos,
      revisao,
      urgencia,
      tempo_humano_s,
      citar,
      aguardar,
      operador_pediu,
    },
    extra,
  ) => {
    try {
      const listaBase = (baloes ?? []).map((b: string) => b.trim()).filter(Boolean);
      const textoBase = listaBase.length ? listaBase.join("\n\n") : (textoArg ?? "").trim();
      if (!candidatos && !textoBase) return fail("passe `texto`, `baloes` ou `candidatos`");
      if (candidatos && textoBase) return fail("`candidatos` é exclusivo com `texto`/`baloes`");

      const { slug, label, jid, ctx, modo, typos, latenciaMaxima_s, trava, historico, linha } = await contextoDoChat(grupo);
      if (!jid) return fail(`destino não encontrado: ${grupo}`);
      const travado = recusaAutonoma(modo, trava, "enviado", operador_pediu === true);
      if (travado) return travado;
      const ignorarScore = revisao === "ignorar";

      let lista = listaBase;
      let texto = textoBase;
      let rev: Revisao | undefined;
      let escolhido: number | undefined;
      let descartados: Array<{ indice: number; score: number; sugestao?: string }> | undefined;

      if (candidatos) {
        const cands = candidatos.map((c: string[]) => c.map((b: string) => b.trim()).filter(Boolean));
        // Candidato vazio é recusado de saída: descartar em silêncio desalinharia os
        // índices de `escolhido`/`descartados` e o registro de calibração.
        const vazio = cands.findIndex((c: string[]) => !c.length);
        if (vazio >= 0) return fail(`candidato ${vazio} está vazio; mande só candidatos com texto`);
        const r = escolherCandidato(cands, { ...ctx, ignorarScore, agora: new Date() });
        if (r.indice < 0) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: Math.min(...r.todas.map((t) => t.score)),
            hits: [],
            bloqueios: r.todas.flatMap((t) => t.bloqueios.map((b) => b.regra)),
            enviado: false,
            candidatos: cands.length,
          });
          return fail(
            `nenhum candidato passou; nada foi enviado. ${r.todas.map((t, i) => `[${i}] ${t.resumo}`).join(" | ")}. ` +
              `Sugestões: ${[...new Set(r.todas.flatMap((t) => t.sugestoes))].join("; ")}. Reescreva e chame de novo.`,
          );
        }
        escolhido = r.indice;
        rev = r.revisao!;
        lista = cands[r.indice]!;
        texto = lista.join("\n\n");
        descartados = r.todas
          .map((t, i) => ({ indice: i, score: t.score, sugestao: t.sugestoes[0] }))
          .filter((d) => d.indice !== r.indice);
      } else {
        const baloesRascunho = lista.length ? lista : [texto];
        rev = revisar({ ...ctx, baloes: baloesRascunho, ignorarScore, agora: new Date() });
        if (!rev.ok) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: rev.score,
            hits: rev.hits.map((h) => h.regra),
            bloqueios: rev.bloqueios.map((b) => b.regra),
            enviado: false,
          });
          return fail(
            `revisão recusou (${rev.resumo}); nada foi enviado. ` +
              `${[...rev.bloqueios, ...rev.hits].map((h) => `${h.regra}: ${h.motivo}`).join(" | ")}. ` +
              `Sugestões: ${rev.sugestoes.join("; ")}. Reescreva seguindo as sugestões e chame de novo.`,
          );
        }
      }

      if (!rev) return fail("revisão não produzida");

      // Texto aprovado pelo operador (revisao: 'ignorar') não passa pela postura.
      if (!ignorarScore) {
        const postura = await posturaDoRascunho(historico, lista.length ? lista : [texto]);
        if (postura.hits.length) {
          void registrarRevisao(DATA_DIR, {
            ts: new Date().toISOString(),
            slug,
            tool: "responder",
            score: rev.score,
            hits: postura.hits.map((h) => h.regra),
            bloqueios: [],
            enviado: false,
          });
          return fail(
            `postura recusou; nada foi enviado. ${postura.hits.map((h) => `${h.regra}: ${h.motivo}`).join(" | ")}. ` +
              `Sugestões: ${postura.hits.map((h) => h.sugestao).join("; ")}. Reescreva e chame de novo.`,
          );
        }
      }

      // extra.signal aborta quando o cliente cancela a tool (Esc do operador):
      // viaja até o coletor, que segura o próximo balão.
      const decorrido_s = decorridoDesdeLeitura(slug);
      const r = await dsSend(
        jid,
        texto,
        {
          humano: true,
          slug,
          typos,
          umBalao: um_balao === true,
          ...(lista.length ? { baloes: lista } : {}),
          ...(urgencia ? { urgencia } : {}),
          ...(citar ? { citar } : {}),
          ...(aguardar === true ? { aguardar: true } : {}),
          ...(decorrido_s !== undefined ? { decorrido_s } : {}),
          ...(latenciaMaxima_s !== undefined ? { latenciaMaxima_s } : {}),
          ...(tempo_humano_s !== undefined ? { tempoHumano_s: tempo_humano_s } : {}),
        },
        { signal: extra.signal },
      );
      // A entrega sai com latência humana: saudação de período que só sairia no
      // período seguinte ("bom dia" às 12h40) é cancelada antes do primeiro balão.
      const avisoSaudacao = r.ticket && aguardar !== true ? saudacaoNaEntrega(texto, r.entregarEm) : null;
      if (avisoSaudacao && r.ticket) {
        const c = await dsCancelarEnvio({ ticket: r.ticket, linha }).catch(() => null);
        void registrarRevisao(DATA_DIR, {
          ts: new Date().toISOString(),
          slug,
          tool: "responder",
          score: rev.score,
          hits: [...rev.hits.map((h) => h.regra), "saudacao_na_entrega"],
          bloqueios: [],
          enviado: false,
          ...(candidatos ? { candidatos: candidatos.length, escolhido } : {}),
        });
        return fail(
          `${avisoSaudacao}. ${c?.cancelado ? "Cancelei a entrega; nada desta mensagem saiu" : "Não consegui cancelar: confira com status_envio antes de reenviar"}. Reescreva e chame de novo.`,
        );
      }
      void registrarRevisao(DATA_DIR, {
        ts: new Date().toISOString(),
        slug,
        tool: "responder",
        score: rev.score,
        hits: rev.hits.map((h) => h.regra),
        bloqueios: [],
        enviado: !r.cancelado,
        ...(candidatos ? { candidatos: candidatos.length, escolhido } : {}),
      });
      const campos = {
        destino: label,
        jid,
        ...(linha ? { linha } : {}),
        modo,
        baloes: r.baloes ?? (lista.length || 1),
        revisao: { score: rev.score, hits: rev.hits.map((h) => h.regra) },
        ...(escolhido !== undefined ? { escolhido, descartados } : {}),
      };
      if (r.ticket && aguardar !== true) {
        return ok(
          {
            ...campos,
            ticket: r.ticket,
            previsao_s: r.previsao_s,
            estado: r.estado,
            entregarEm: r.entregarEm,
            regime: r.regime,
            ...(r.duracao_s !== undefined ? { duracao_s: r.duracao_s } : {}),
            ...(r.substituiu
              ? {
                  substituiu: r.substituiu,
                  substituiu_enviados: r.substituiu_enviados ?? 0,
                  substituiu_baloes_enviados: r.substituiu_baloes_enviados ?? [],
                }
              : {}),
            ...(r.descartados?.length ? { descartados: r.descartados } : {}),
            ...(r.jid_corrigido_de && r.jid
              ? {
                  jid: r.jid,
                  jid_corrigido_de: r.jid_corrigido_de,
                  slug_correto: linha && linha !== "principal" ? `${linha}--dm-${r.jid.split("@")[0]}` : `dm-${r.jid.split("@")[0]}`,
                }
              : {}),
          },
          `Entrega agendada pra "${label}": ticket ${r.ticket}, começa a digitar em ~${formatarPrevisao(r.previsao_s)} (regime ${r.regime ?? "?"})` +
            (r.duracao_s !== undefined
              ? ` e leva mais ~${formatarPrevisao(r.duracao_s)} pra sair inteira (${r.baloes ?? (lista.length || 1)} balão(ões), no ritmo de digitação do operador). Não conclua que travou antes disso.`
              : ".") +
            (r.substituiu
              ? ` Substituiu o ticket ${r.substituiu}, que JÁ TINHA ENVIADO ${r.substituiu_enviados ?? 0} balão(ões)` +
                (r.substituiu_baloes_enviados?.length ? `: ${r.substituiu_baloes_enviados.map((b) => `«${b}»`).join(" | ")}. O cliente já recebeu esses; não repita.` : ".")
              : "") +
            (r.descartados?.length
              ? ` ${r.descartados.length} balão(ões) do seu pedido NÃO entraram por repetir mensagem já enviada há pouco: ${r.descartados.map((b) => `«${b}»`).join(" | ")}.`
              : "") +
            (r.jid_corrigido_de && r.jid
              ? ` O WhatsApp corrigiu o destino: a conta desse número é ${r.jid} (o pedido foi ${r.jid_corrigido_de}). Daqui pra frente use o chat \`dm-${r.jid.split("@")[0]}\` pra ler e responder.`
              : "") +
            (escolhido !== undefined ? ` Candidato ${escolhido} escolhido (score ${rev.score}).` : "") +
            " Acompanhe com status_envio; cancelar_envio cancela. Se o plantão avisar 'Entrega interrompida', releia o chat.",
        );
      }
      if (r.cancelado) {
        const enviados = r.enviados ?? 0;
        return ok(
          { ...campos, cancelado: true, enviados },
          `Envio CANCELADO: ${enviados} de ${r.baloes ?? "?"} balões saíram antes. Confira com ler_mensagens o que chegou no chat antes de reenviar.`,
        );
      }
      return ok(
        campos,
        `Mensagem enviada para "${label}".${escolhido !== undefined ? ` Candidato ${escolhido} escolhido (score ${rev.score}).` : ""}`,
      );
    } catch (e) {
      return falhaEnvio(e);
    }
  },
);

registrarTool(
  "responder_midia",
  {
    description:
      "Envia um arquivo para um grupo no WhatsApp: imagem com legenda, documento/PDF, áudio (nota de voz) ou vídeo. " +
      "REGRA: só chame DEPOIS de confirmar com o usuário o destinatário e o arquivo. Se houver legenda (caption), o texto deve passar pela skill de voz do operador e ser confirmado, igual ao 'responder'. " +
      "O 'path' é o mediaPath de uma mensagem já recebida (campo 'midia') OU o caminho absoluto de um arquivo dentro de uma pasta de mídia de chat no DATA_DIR " +
      "(<slug>/image|video|audio|document|sticker|gif/<arquivo>); qualquer outro caminho é recusado.",
    inputSchema: {
      grupo: z.string().describe("nome exato do grupo OU o jid"),
      kind: z.enum(["image", "document", "audio", "video"]).describe("tipo do arquivo"),
      path: z.string().describe("mediaPath relativo (de uma mensagem recebida) OU caminho absoluto de mídia de chat dentro do DATA_DIR"),
      caption: z.string().optional().describe("legenda (ignorada em audio); escreva na voz do operador, é revisada como o responder"),
      fileName: z.string().optional().describe("obrigatório para document — nome exibido"),
      mimetype: z.string().optional().describe("opcional (document); inferido pela extensão se ausente"),
      operador_pediu: OPERADOR_PEDIU,
    },
  },
  async ({ grupo, kind, path, caption, fileName, mimetype, operador_pediu }, extra) => {
    try {
      // Só mídia de chat (allowlist de caminho-midia) antes de qualquer leitura:
      // /etc/passwd, api-tokens.json, `..` e dotfile nunca chegam ao upload.
      // Remoto: absoluto só se o arquivo existe aqui (sobe os bytes); senão o relativo.
      const abs = caminhoEnvioMidia(path);
      validarTamanhoMidia(abs);
      const { ctx, modo, trava, slug, linha } = await contextoDoChat(grupo);
      const travado = recusaAutonoma(modo, trava, "enviado", operador_pediu === true);
      if (travado) return travado;
      if (caption?.trim()) {
        const rev = revisar({ ...ctx, agora: new Date(), baloes: [caption.trim()] });
        if (!rev.ok) return fail(`revisão recusou a legenda (${rev.resumo}); nada foi enviado. Sugestões: ${rev.sugestoes.join("; ")}.`);
      }
      const destinoMidia = await resolveDestino(grupo);
      const { jid, label } = destinoMidia;
      if (!jid) return fail(`destino não encontrado: ${grupo}`);
      if (kind === "document" && !fileName) return fail("fileName é obrigatório para document");
      // F2: slug/linha do destino viajam junto — sem eles a mídia saía pela principal.
      await dsSendMedia(
        { jid, kind, path: abs, caption, fileName, mimetype, slug: destinoMidia.slug ?? slug, linha: destinoMidia.linha ?? linha },
        { signal: extra.signal },
      );
      return ok({ destino: label, jid, kind }, `Arquivo (${kind}) enviado para "${label}".`);
    } catch (e) {
      return falhaEnvio(e);
    }
  },
);

registrarTool(
  "cancelar_envio",
  {
    description:
      "Cancela uma entrega humanizada AGENDADA ou EM ANDAMENTO: o balão que ainda não saiu não sai; " +
      "o que já saiu fica. Use na hora, SEM confirmar, quando o operador disser 'cancela'/'para'/'não manda'. " +
      "Por chat (grupo) ou por ticket. Depois chame ler_mensagens no chat pra ver o que chegou a sair antes de reenviar.",
    inputSchema: {
      grupo: z.string().optional().describe("slug, nome exato ou jid do chat cujo envio deve parar"),
      ticket: z.string().optional().describe("id do ticket devolvido pelo responder"),
    },
  },
  async ({ grupo, ticket }) => {
    try {
      if (!grupo && !ticket) return fail("passe grupo ou ticket");
      let jid: string | undefined;
      let label = ticket ?? "";
      let slugDest: string | undefined;
      let linhaDest: string | undefined;
      if (grupo) {
        const d = await resolveDestino(grupo);
        if (!d.jid) return fail(`destino não encontrado: ${grupo}`);
        jid = d.jid;
        label = d.label;
        slugDest = d.slug;
        linhaDest = d.linha;
      } else if (ticket) {
        // F3: ticket sem grupo — resolve a linha-dona em vez de assumir a padrão
        // (um "não achou" na principal deixaria a entrega da Oficina sair).
        linhaDest = await linhaDonaDoTicket(ticket);
      }
      const r = await dsCancelarEnvio(
        ticket ? { ticket, ...(linhaDest ? { linha: linhaDest } : {}) } : { jid, ...(slugDest ? { slug: slugDest } : {}), ...(linhaDest ? { linha: linhaDest } : {}) },
      );
      return ok(
        { destino: label, jid, cancelado: r.cancelado, ...(r.ticket ? { ticket: r.ticket } : {}), ...(r.enviados !== undefined ? { enviados: r.enviados } : {}) },
        r.cancelado
          ? `Entrega ${r.ticket ?? ""}${grupo ? ` pra "${label}"` : ""} cancelada (${r.enviados ?? 0} balão(ões) já tinham saído) — confira com ler_mensagens.`
          : `Nenhuma entrega agendada ou em andamento${grupo ? ` pra "${label}"` : ` com ticket ${ticket}`} (já terminou ou nem começou).`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "coletor offline?");
    }
  },
);

registrarTool(
  "liberar_anti_flood",
  {
    description:
      "Libera o envio automático num chat que o anti-flood bloqueou (recusa com regra 'bloqueado'). " +
      "Use quando o operador pedir, ou quando a recusa 'bloqueado' chegar e você tiver algo legítimo a responder: " +
      "primeiro junte tudo que falta numa mensagem só, depois libere e envie essa mensagem uma vez. " +
      "Não libere para repetir o que já foi recusado nem em sequência no mesmo chat. Sem grupo, lista o que está bloqueado.",
    inputSchema: {
      grupo: z
        .string()
        .optional()
        .describe("slug, nome exato ou jid do chat; 'todos' libera todos; vazio só lista"),
    },
  },
  async ({ grupo }) => {
    try {
      if (!grupo) {
        // F3: listar varre todas as linhas ativas (a Oficina também bloqueia).
        const registro = await dsLinhas().catch(() => undefined);
        const candidatas = registro ? linhasAtivas(registro).map((l) => l.id) : [undefined];
        const bloqueados: Array<{ jid: string; slug?: string; desde: number }> = [];
        for (const linhaId of candidatas) {
          const r = await dsLiberarAntiFlood("__nenhum__", linhaId).catch(() => null);
          if (r) bloqueados.push(...r.bloqueados);
        }
        return ok(
          { bloqueados },
          bloqueados.length
            ? `Bloqueados: ${bloqueados.map((b) => b.slug ?? b.jid).join(", ")}.`
            : "Nenhum chat bloqueado pelo anti-flood.",
        );
      }
      let alvo = grupo;
      let label = grupo;
      let linhaAlvo: string | undefined;
      if (grupo.trim().toLowerCase() === "todos") {
        // F3: "todos" libera em TODAS as linhas ativas, não só na principal.
        const registro = await dsLinhas().catch(() => undefined);
        const candidatas = registro ? linhasAtivas(registro).map((l) => l.id) : [undefined];
        const liberados: string[] = [];
        const bloqueados: Array<{ jid: string; slug?: string; desde: number }> = [];
        for (const linhaId of candidatas) {
          const r = await dsLiberarAntiFlood("todos", linhaId).catch(() => null);
          if (r) {
            liberados.push(...r.liberados);
            bloqueados.push(...r.bloqueados);
          }
        }
        return ok(
          { liberados, bloqueados },
          liberados.length
            ? `Anti-flood liberado em ${liberados.join(", ")}. As regras de ritmo continuam valendo: mande uma mensagem só.`
            : "Nenhum chat estava bloqueado.",
        );
      }
      const d = await resolveDestino(grupo);
      if (!d.jid) return fail(`destino não encontrado: ${grupo}`);
      // Alvo continua o jid (contrato do coletor); a linha viaja separada e
      // roteia o pedido ao coletor certo.
      alvo = d.jid;
      label = d.label;
      linhaAlvo = d.linha;
      const r = await dsLiberarAntiFlood(alvo, linhaAlvo);
      return ok(
        { liberados: r.liberados, bloqueados: r.bloqueados },
        r.liberados.length
          ? `Anti-flood liberado em ${r.liberados.join(", ")}. As regras de ritmo continuam valendo: mande uma mensagem só.`
          : `"${label}" não estava bloqueado.`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "coletor offline?");
    }
  },
);

registrarTool(
  "status_envio",
  {
    description:
      "Estado de uma entrega humanizada: por chat (grupo) ou por ticket. Devolve estado (agendado/entregando/" +
      "entregue/cancelado/interrompido), motivo, balões enviados/total e previsão. Use depois do 'responder' pra saber se " +
      "a mensagem já saiu: 'entregando 0/N' por alguns minutos é o ritmo humano, não travamento. Passe grupo OU ticket; " +
      "pra cancelar, 'cancelar_envio'.",
    inputSchema: {
      grupo: z.string().optional().describe("slug, nome exato ou jid"),
      ticket: z.string().optional().describe("id do ticket devolvido pelo responder"),
    },
  },
  async ({ grupo, ticket }) => {
    try {
      if (!grupo && !ticket) return fail("passe grupo ou ticket");
      let jid: string | undefined;
      let slugDest: string | undefined;
      let linhaDest: string | undefined;
      if (!ticket && grupo) {
        const d = await resolveDestino(grupo);
        if (!d.jid) return fail(`destino não encontrado: ${grupo}`);
        jid = d.jid;
        slugDest = d.slug;
        linhaDest = d.linha;
      } else if (ticket) {
        linhaDest = await linhaDonaDoTicket(ticket);
      }
      const e = await dsStatusEntrega(
        ticket ? { ticket, ...(linhaDest ? { linha: linhaDest } : {}) } : { jid, ...(slugDest ? { slug: slugDest } : {}), ...(linhaDest ? { linha: linhaDest } : {}) },
      );
      if (!e) return ok({ entrega: null }, "Nenhuma entrega registrada pra esse chat/ticket.");
      return ok({ entrega: e }, descreverEntrega(e));
    } catch (e) {
      return fail(e instanceof Error ? e.message : "coletor offline?");
    }
  },
);

registrarTool(
  "editar_mensagem",
  {
    description:
      "Edita uma mensagem JÁ ENVIADA por você/pela IA (o WhatsApp marca 'editada'). Use pra corrigir " +
      "erro ou atualizar info numa msg recente. Só funciona em mensagem PRÓPRIA (fromMe) — ATENÇÃO: " +
      "mensagens que o OPERADOR mandou do celular também são fromMe (mesma conta) e são editáveis por " +
      "esta tool. Por isso NUNCA escolha o msgId por posição ('a última'): pegue via ler_mensagens e " +
      "CONFIRA que o texto da msg alvo é exatamente o que você quer substituir antes de chamar. " +
      "CONFIRMAÇÃO: mesma convenção do responder — no modo 'confirmar', mostre o texto novo e espere " +
      "OK antes de chamar.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo/DM, nome exato, OU jid"),
      msgId: z.string().describe("id da mensagem a editar (de ler_mensagens)"),
      texto: z.string().describe("texto NOVO completo (substitui o anterior)"),
      operador_pediu: OPERADOR_PEDIU,
    },
  },
  async ({ grupo, msgId, texto, operador_pediu }) => {
    try {
      const { ctx, modo, trava, linha } = await contextoDoChat(grupo);
      const travado = recusaAutonoma(modo, trava, "editado", operador_pediu === true);
      if (travado) return travado;
      const rev = revisar({ ...ctx, agora: new Date(), baloes: [texto.trim()] });
      if (!rev.ok) return fail(`revisão recusou (${rev.resumo}); nada foi editado. Sugestões: ${rev.sugestoes.join("; ")}.`);
      const destinoEdit = await resolveDestino(grupo);
      const { jid, label } = destinoEdit;
      if (!jid) return fail(`destino não encontrado: ${grupo}`);
      await dsEditMessage(jid, msgId, texto, destinoEdit.linha ?? linha);
      return ok({ destino: label, msgId }, `Mensagem editada em "${label}".`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "coletor offline?");
    }
  },
);

registrarTool(
  "reagir",
  {
    description:
      "Reage com um emoji a uma mensagem (👍, ❤️, 😂...). Às vezes a resposta humana é SÓ uma reação — " +
      "prefira isso a um balão de 'ok!' quando couber. Emoji vazio ('') REMOVE a reação. O msgId vem do " +
      "ler_mensagens. A tool resolve sozinha a key completa (autor/fromMe) pelo histórico — " +
      "participant/fromMe manuais só como override raro.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo/DM, nome exato, OU jid"),
      msgId: z.string().describe("id da mensagem alvo (de ler_mensagens)"),
      emoji: z.string().describe("emoji da reação; '' remove"),
      participant: z.string().optional().describe("override raro: jid do autor da msg"),
      fromMe: z.boolean().optional().describe("override raro: true se a msg alvo é do coletor"),
    },
  },
  async ({ grupo, msgId, emoji, participant, fromMe }) => {
    try {
      const destino = await resolveDestino(grupo);
      const { jid, label } = destino;
      if (!jid) return fail(`destino não encontrado: ${grupo}`);
      // A key da reação precisa de fromMe (e, em grupo, do participant autor) —
      // sem eles o WhatsApp descarta a reação em silêncio no aparelho. O
      // histórico sabe de quem é a msg, então resolvemos aqui em vez de exigir
      // do chamador. Override manual só quando o chamador passa explicitamente.
      if (participant === undefined && fromMe === undefined) {
        const slug = pastaDoChat(destino, grupo);
        const alvo = alvoDaReacao((await mensagensDaConversa(slug)).msgs, msgId);
        if (!alvo.found) {
          return fail(
            `mensagem ${msgId} não encontrada no histórico de "${label}" (pasta ${slug}); ` +
              "confira o msgId em ler_mensagens — reação com key incompleta seria descartada pelo WhatsApp",
          );
        }
        fromMe = alvo.fromMe;
        participant = alvo.participant;
      }
      await dsReact(jid, msgId, emoji, participant, fromMe, destino.linha);
      return ok({ destino: label, msgId, emoji }, emoji ? `Reação ${emoji} enviada.` : "Reação removida.");
    } catch (e) {
      return fail(e instanceof Error ? e.message : "coletor offline?");
    }
  },
);

registrarTool(
  "editar_perfil",
  {
    description:
      "Edita o PERFIL do WhatsApp do operador: nome, recado/'sobre' (status) e/ou foto. " +
      "Passe só os campos que quer mudar. 'foto' é caminho absoluto de imagem OU o mediaPath de uma mensagem recebida. " +
      "CONFIRMAÇÃO: o perfil é PÚBLICO (todo contato vê). Você DEVE mostrar ao operador o que vai mudar e ter o OK ANTES de chamar — " +
      "mesma convenção do 'responder'. Não é trava de código; não burle. " +
      "LIMITE: catálogo, localização, link e horário-oficial do business são read-only no WhatsApp (não editáveis por aqui).",
    inputSchema: {
      nome: z.string().optional().describe("novo nome do perfil (push name)"),
      recado: z.string().optional().describe("novo recado/'sobre' (status do perfil)"),
      foto: z
        .string()
        .optional()
        .describe("mediaPath relativo (de uma mensagem recebida) OU caminho absoluto de mídia de chat dentro do DATA_DIR"),
      linha: z
        .string()
        .optional()
        .describe("linha de WhatsApp a editar (id do registro, ex.: 'oficina'); sem ela, vale a padrão"),
    },
  },
  async ({ nome, recado, foto, linha }) => {
    if (!nome && !recado && !foto) {
      return fail("nada para editar: passe nome, recado e/ou foto");
    }
    const aplicado: string[] = [];
    try {
      // Mesma allowlist do responder_midia; remoto manda o relativo, nunca o caminho do Mac.
      const picturePath = foto ? caminhoFotoPerfil(foto) : undefined;
      await dsEditarPerfil({
        name: nome,
        status: recado,
        picturePath,
        linha: linha ?? linhaDoPedido.getStore(),
      });
      if (nome) aplicado.push("nome");
      if (recado) aplicado.push("recado");
      if (foto) aplicado.push("foto");
      return ok({ aplicado }, `Perfil atualizado (${aplicado.join(", ")}).`);
    } catch (e) {
      const falha = e instanceof Error ? e.message : "coletor offline?";
      return fail(
        aplicado.length
          ? `parcial — aplicado: ${aplicado.join(", ")}; falhou no resto: ${falha}`
          : falha,
      );
    }
  },
);

registrarTool(
  "marcar_resolvido",
  {
    description:
      "Tira um chat (grupo ou DM) da fila de pendências marcando-o como resolvido até um momento: mensagem de cliente que " +
      "chegar DEPOIS faz ele voltar pra fila. Não envia nada nem avisa o cliente. Sem 'ate', usa agora. Pra parar de alertar " +
      "o chat de vez, use 'silenciar_grupo'.",
    inputSchema: {
grupo: z.string().describe("slug, nome ou jid do chat (de listar_grupos)"),
      ate: z
        .string()
        .optional()
        .describe("ISO timestamp 'resolvido até aqui'; default = agora"),
    },
  },
async ({ grupo, ate }) => {
    try {
      const iso = ate === undefined ? new Date().toISOString() : dataIsoUtc(ate);
      if (iso === null) return fail("ate precisa ser uma data ISO");
      // Mesma regra do painel: resolverConversa grava o corte em todos os lados da
      // conversa (DM telefone × LID) e solta o responsável. No modo remoto quem
      // resolve é a rota /api/triage do painel, que já usa resolverConversa.
      const { slug } = await slugDeChat(grupo);
      if (mcpRemote()) await dsSetResolved(slug, iso);
      else await resolverConversa(slug, iso);
      return ok({ grupo, ate: iso }, `Grupo "${grupo}" marcado como resolvido até ${iso}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao marcar resolvido");
    }
  },
);

registrarTool(
  "silenciar_grupo",
  {
    description:
      "Silencia (true) ou reativa (false) um chat, grupo ou DM: as mensagens continuam sendo coletadas e lidas, mas o chat " +
      "sai da fila de pendências e não alerta. Use em grupo de aviso ou conversa que não pede resposta. Reversível. Pra tirar " +
      "da fila só até agora (volta se o cliente escrever), use 'marcar_resolvido'.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo (de listar_grupos)"),
      silenciar: z.boolean().describe("true = silencia; false = dessilencia"),
    },
  },
  async ({ grupo, silenciar }) => {
    try {
      const { slug } = await slugDeChat(grupo);
      await dsSetMuted(slug, silenciar);
      return ok({ grupo, silenciado: silenciar }, `Grupo "${grupo}" ${silenciar ? "silenciado" : "dessilenciado"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao silenciar grupo");
    }
  },
);

registrarTool(
  "anotar",
  {
    description:
      "Grava a nota livre (mini-CRM) de um chat, SUBSTITUINDO a anterior por inteiro: pra acrescentar, leia antes com " +
      "'ler_notas'. Use pra contexto que não está nas mensagens (combinados, contatos, preferências do cliente). " +
      "Fica só no painel, o cliente não vê. Nota vazia apaga.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo (de listar_grupos)"),
      nota: z.string().describe("texto da nota; vazio remove a entrada"),
    },
  },
  async ({ grupo, nota }) => {
    try {
      const { slug } = await slugDeChat(grupo);
      await dsSetNote(slug, nota);
      return ok({ grupo, removida: nota.trim() === "" }, `Nota do grupo "${grupo}" salva.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao anotar");
    }
  },
);

registrarTool(
  "ler_notas",
  {
    description: "Lê as notas livres (mini-CRM) gravadas com 'anotar'. Com 'grupo', só a daquele chat; sem, todas. Só lê.",
    inputSchema: {
      grupo: z.string().optional().describe("slug para restringir a um grupo"),
    },
  },
  async ({ grupo: grupoPedido }) => {
    try {
      const { notes } = await dsTriage();
      if (grupoPedido) {
        const { slug: grupo, nota_slug } = await slugDeChat(grupoPedido);
        return text({ ...(nota_slug ? { nota_slug } : {}), grupo: grupoPedido, nota: notes[grupo] ?? null });
      }
      return text({ notas: notes });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler notas");
    }
  },
);

registrarTool(
  "alertar_chat",
  {
    description:
      "Liga/desliga o alerta de novidades para um chat — grupo OU DM — por slug. " +
      "Opt-in por conversa usado por `novidades` e pelo plantão (`--alertar`). " +
      "Depois de ativado, use `novidades` para puxar o que chegou.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo ou DM (de listar_grupos; DM = dm-<id>)"),
      ativar: z.boolean().describe("true = passa a te notificar; false = para"),
    },
  },
  async ({ grupo, ativar }) => {
    try {
      const { slug } = await slugDeChat(grupo);
      await dsSetAlert(slug, ativar);
      return ok({ grupo, alertando: ativar }, `Alerta de "${grupo}" ${ativar ? "ligado" : "desligado"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao definir alerta");
    }
  },
);

registrarTool(
  "definir_modo",
  {
    description:
      "Define se um chat está em modo AUTÔNOMO (a IA envia sem confirmar) ou CONFIRMAR (default: a IA " +
      "mostra o texto e espera OK do operador antes de enviar). Persiste por chat — você liga uma vez e " +
      "vale até desligar, sem depender de re-combinar a cada msg. O `responder` lê esse modo. É " +
      "convenção respeitada pela IA, não trava de código.",
    inputSchema: {
      grupo: z.string().describe("slug do grupo ou DM (de listar_grupos; DM = dm-<id>)"),
      autonomo: z
        .boolean()
        .optional()
        .describe("true = IA envia direto; false = volta pro padrão 'confirmar antes'; ausente = não mexe"),
      typos: z
        .boolean()
        .optional()
        .describe(
          "liga/desliga typo proposital (raro, ~3%) corrigido com um balão '*palavra' — humanização; default OFF",
        ),
      latencia_maxima_s: z
        .number()
        .int()
        .positive()
        .nullable()
        .optional()
        .describe("teto (segundos) da latência humana das entregas desse chat; null = padrão (4 h)"),
    },
  },
  async ({ grupo, autonomo, typos, latencia_maxima_s }) => {
    try {
      const { slug } = await slugDeChat(grupo);
      if (autonomo !== undefined) await dsSetAutonomo(slug, autonomo);
      if (typos !== undefined) await dsSetTypos(slug, typos);
      if (latencia_maxima_s !== undefined) await dsSetLatenciaMaxima(slug, latencia_maxima_s);
      const partes: string[] = [];
      if (autonomo !== undefined) partes.push(`modo ${autonomo ? "AUTÔNOMO" : "CONFIRMAR"}`);
      if (typos !== undefined) partes.push(`typos ${typos ? "on" : "off"}`);
      if (latencia_maxima_s !== undefined) partes.push(`latência máxima ${latencia_maxima_s === null ? "padrão" : `${latencia_maxima_s} s`}`);
      return ok(
        { grupo, modo: autonomo === undefined ? undefined : autonomo ? "autonomo" : "confirmar", typos, latencia_maxima_s },
        partes.length ? `"${grupo}": ${partes.join(", ")}.` : `"${grupo}": nada alterado.`,
      );
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao definir modo");
    }
  },
);

registrarTool(
  "novidades",
  {
    description:
      "Puxa as mensagens novas dos chats marcados com alerta desde a última vez que você viu, e marca como visto. " +
      "Pra ver quem espera em todos os chats sem marcar nada, use 'caixa_de_entrada'. " +
      "FILTRA só mensagens de CLIENTE (descarta as suas e as do time) — em grupo interno isso pode " +
      "voltar vazio mesmo tendo msg nova; nesse caso o retorno traz `ignoradas_por_papel` e uma nota " +
      "sugerindo ler_mensagens. Use ao ser notificado de mensagem nova. Avança o checkpoint (não " +
      "repete na próxima) a menos que marcar=false. Com 'grupo', restringe a um chat.",
    inputSchema: {
      grupo: z.string().optional().describe("slug pra restringir a um chat; ausente = todos os alertados"),
      marcar: z
        .boolean()
        .optional()
        .describe("default true (avança o checkpoint); false = só espia, não marca como visto"),
    },
  },
  async ({ grupo, marcar }) => {
    try {
      const triage = await dsTriage();
      const alertados = grupo
        ? [grupo]
        : Object.keys(triage.alertar).filter((s) => triage.alertar[s]);
      if (alertados.length === 0) {
        return text({ chats: [], total: 0, nota: "Nenhum chat com alerta ligado (use alertar_chat)." });
      }
      const [c, seen] = await Promise.all([contacts(), dsAgentSeen()]);
      const chats: unknown[] = [];
      const updates: Record<string, string> = {};
      let total = 0;
      let ignoradas = 0;
      for (const slug of alertados) {
        const msgs = await dsGroupMessages(slug);
        const { mensagens, latest, ignoradasNaoCliente } = selectNew(msgs, seen[slug], c);
        if (latest) updates[slug] = latest;
        ignoradas += ignoradasNaoCliente;
        if (mensagens.length === 0) continue;
        total += mensagens.length;
        chats.push({
          grupo: slug,
          nome: msgs.at(-1)?.group ?? slug,
          novas: mensagens.length,
          mensagens: mensagens.slice(-30), // teto de apresentação
        });
      }
      if (marcar !== false) await dsSetAgentSeen(updates);
      // Vazio silencioso era atrito: distinguir "nada novo" de "tinha coisa nova
      // mas filtrei tudo por papel" (comum em grupo interno onde todos são team).
      if (total === 0 && ignoradas > 0) {
        return text({
          chats: [],
          total: 0,
          ignoradas_por_papel: ignoradas,
          nota: `${ignoradas} msg(s) nova(s), mas nenhuma de cliente (são de team/você). Pra ver mesmo assim, use ler_mensagens.`,
        });
      }
      return text({ chats, total });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao buscar novidades");
    }
  },
);

registrarTool(
  "etiquetar",
  {
    description:
      "Define as ETIQUETAS de um chat (empresa/contrato/pessoal — ex.: 'Empresa A', 'Freelance'). " +
      "É o rótulo que diz de qual contexto de trabalho aquele grupo/contato é — use pra saber COM QUEM " +
      "está falando antes de redigir. Lista vazia remove todas. Pra LER as etiquetas de todos os chats, " +
      "use estado_triagem (campo `etiquetas`).",
    inputSchema: {
      grupo: z.string().describe("slug do grupo ou DM (de listar_grupos; DM = dm-<id>)"),
      etiquetas: z
        .array(z.string())
        .describe("lista completa de etiquetas do chat (substitui as atuais; [] remove)"),
    },
  },
  async ({ grupo, etiquetas }) => {
    try {
      const { slug } = await slugDeChat(grupo);
      await dsSetEtiquetas(slug, etiquetas);
      return ok({ grupo, etiquetas }, `Etiquetas de "${grupo}": ${etiquetas.join(", ") || "(nenhuma)"}.`);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao etiquetar");
    }
  },
);

registrarTool(
  "caixa_de_entrada",
  {
    description:
      "Quem está esperando resposta em todos os chats coletados (o operador não precisa abrir o WhatsApp). " +
      "Use pra 'quem me mandou mensagem?', 'tem cliente esperando?', 'o que rolou hoje?'. " +
      "Cada item traz o chat e, se alguém espera, `esperando` (quem, prévia, desde quando, há quanto tempo); " +
      "pendentes vêm primeiro, quem espera há mais tempo no topo. Esperando = a última fala é de cliente " +
      "(ou te mencionaram) e ninguém da conta respondeu depois; chat silenciado ou marcado resolvido não entra. " +
      "Só lê: não marca nada como visto (ao contrário de `novidades`). `todos: true` inclui os chats em que " +
      "cliente escreveu desde `desde` mesmo já respondidos, com `do_cliente_desde`. Conversa que o cliente " +
      "fechou (\"ok\", \"combinado\", \"valeu\", figurinha) não entra: vem só a contagem em `encerrados`. " +
      "Espera cuja última fala do cliente passou de `dias` (default 7) vem resumida em `antigos` (nome e tempo). " +
      "Se vier `avisos` (serviço de IA falhando), mostre ANTES de tudo, numa linha cada. Mostre a data e hora " +
      "de Brasília da última mensagem (`ultima_brt`) com quanto tempo faz em relação a `agora_brt` (ex: \"28/10 09:34, há 2h\"). " +
      "Pra ler a conversa, `ler_mensagens(grupo)`.",
    inputSchema: {
      todos: z.boolean().optional().describe("default false = só quem espera resposta; true = também o que se mexeu desde `desde`"),
      desde: z.string().optional().describe("ISO (ex 2026-10-28T09:00:00-03:00); só no modo todos; default = últimas 24 h"),
      grupos: z.array(z.string()).optional().describe("slugs pra restringir"),
      dias: z.number().int().positive().optional().describe("default 7: espera mais velha que isso vai pra `antigos`"),
    },
  },
  async ({ todos, desde, grupos, dias }) => {
    try {
      if (desde && Number.isNaN(Date.parse(desde))) return fail("desde precisa ser uma data ISO");
      const c = await dsCaixaEntrada({
        todos: todos === true,
        ...(desde ? { desde: new Date(desde).toISOString() } : {}),
        ...(grupos?.length ? { grupos } : {}),
        ...(dias ? { dias } : {}),
      });
      const esperando = c.itens.filter((i) => i.esperando).length;
      // A nuvem traz a saúde do que roda lá; postura e vídeo rodam aqui no MCP.
      const avisos = [...new Set([...(await lerAvisosDeSaude()), ...(c.avisos ?? [])])];
      const notaLocal = c.total === 0 && !cloudEnabled() ? notaModoLocal({ nuvemConfigurada: false, chats: (await dsListGroups()).length, dataDir: DATA_DIR }) : null;
      return text({
        ...(avisos.length ? { avisos } : {}),
        ...c,
        esperando,
        ...(c.total === 0 ? { nota: notaLocal ?? (c.modo === "pendentes" ? "Ninguém esperando resposta." : "Nenhum cliente escreveu nesse período.") } : {}),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao montar a caixa de entrada");
    }
  },
);

registrarTool(
  "estado_triagem",
  {
    description:
"Retorna o estado de triagem (resolved/status/snoozedUntil/markedUnread/muted/notes/lastSeen/copilot/alertar/autonomo/typos/memorySources/etiquetas/latenciaMaxima/sinaisIgnorados) pra " +
      "IA saber o que já foi tratado, quais chats acompanha (copilot), quais alertam, e o modo de envio " +
      "de cada um (autonomo: true = envia direto; ausente = confirmar antes). Com `grupo`, devolve só o valor desse chat em cada chave (null = ausente).",
    inputSchema: {
      grupo: z.string().optional().describe("slug, nome, jid ou nome novo do chat; omitido = estado inteiro"),
    },
  },
  async ({ grupo }) => {
    try {
      const state = await dsTriage();
      if (!grupo) return text(state);
      const { slug } = await slugDeChat(grupo);
      // DM partida: autonomo/alertar podem estar gravados no slug irmão (telefone × LID).
      let slugs = [slug];
      const registro = await dsLinhas().catch(() => undefined);
      if (/^dm-\d+$/.test(separarChave(slug, registro).slug)) {
        try {
          const existentes = new Set((await dsListGroups()).map((g) => g.chave ?? g.slug));
          slugs = slugsIrmaosDeDm(slug, await contacts(), existentes);
          if (!slugs.includes(slug)) slugs = [slug, ...slugs];
        } catch {
          /* sem a lista de irmãos, vale só o canônico */
        }
      }
      return text(triagemDoGrupo(state as unknown as Record<string, unknown>, slugs));
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler triagem");
    }
  },
);

const AVISO_CONVIDADOS =
  "CONVIDADOS: o Google manda e-mail de convite na hora. Só inclua convidados quando o operador pedir, " +
  "e antes mostre a ele o evento (título, quando, quem) e espere o OK. Sem convidados, ninguém recebe nada.";

registrarTool(
  "agenda_ver",
  {
    description:
      "Lê o Google Agenda do operador (todas as agendas da conta) numa janela de datas; padrão hoje até daqui a 7 dias. " +
      "Cada evento traz `agenda` e `id` (use em agenda_editar/agenda_apagar) e `hora_brt` em horário de Brasília; `organizador` = reunião de outra pessoa, que só ela altera. " +
      "Desconectado = erro pedindo para reconectar em /agenda no painel.",
    inputSchema: {
      de: z.string().optional().describe("início: YYYY-MM-DD ou data-hora ISO (sem fuso = Brasília)"),
      ate: z.string().optional().describe("fim exclusivo: YYYY-MM-DD ou data-hora ISO; no máximo 62 dias depois de `de`"),
      agendas: z.array(z.string()).optional().describe("ids de agenda para filtrar; omitido = todas"),
    },
  },
  async ({ de, ate, agendas }) => {
    try {
      const inicio = de ?? diaBrt(Date.now());
      const fim = ate ?? somarDias(inicio.slice(0, 10), 7);
      const [estado, eventos] = await Promise.all([dsAgendaEstado(), dsAgendaEventos(inicio, fim, agendas)]);
      const nomes = new Map(estado.agendas.map((a) => [a.id, a.nome]));
      return text({
        conta: estado.email,
        de: inicio,
        ate: fim,
        total: eventos.length,
        eventos: eventos.map((ev) => resumoParaIa(ev, nomes.get(ev.agenda))),
      });
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao ler a agenda");
    }
  },
);

registrarTool(
  "agenda_marcar",
  {
    description:
      "Cria um evento no Google Agenda do operador. Marque só o que foi combinado de fato (data e hora claras) ou o que " +
      `o operador pediu. ${AVISO_CONVIDADOS} Devolve o evento criado com \`id\`, \`agenda\`, \`hora_brt\`, \`link\` e o link do Meet.`,
    inputSchema: {
      titulo: z.string().describe("título do evento"),
      inicio: z.string().describe("data-hora ISO (sem fuso = Brasília) ou YYYY-MM-DD com dia_inteiro"),
      fim: z.string().optional().describe("fim; sem ele vale duracao_min"),
      duracao_min: z.number().int().optional().describe("duração em minutos quando não há fim; padrão 30"),
      dia_inteiro: z.boolean().optional().describe("true = evento de dia inteiro"),
      agenda: z.string().optional().describe("id da agenda; padrão a principal"),
descricao: z.string().optional().describe("descrição do evento"),
      local: z.string().optional().describe("local do evento"),
      convidados: z.array(z.string()).optional().describe("e-mails; o Google manda convite por e-mail"),
      meet: z.boolean().optional().describe("true = cria link do Google Meet"),
    },
  },
  async ({ titulo, inicio, fim, duracao_min, dia_inteiro, agenda, descricao, local, convidados, meet }) => {
    try {
      const ev = await dsAgendaCriar({
        titulo,
        inicio,
        fim,
        duracaoMin: duracao_min,
        diaInteiro: dia_inteiro,
        agenda,
        descricao,
        local,
        convidados,
        meet,
      });
      return ok({ criado: resumoParaIa(ev) }, "Evento criado no Google Agenda.");
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao criar o evento");
    }
  },
);

registrarTool(
  "agenda_editar",
  {
    description:
      "Altera um evento (só os campos passados). Início sem fim mantém a duração. `convidados` SUBSTITUI a lista. " +
      `${AVISO_CONVIDADOS} Em evento recorrente, muda só esta ocorrência.`,
    inputSchema: {
      agenda: z.string().describe("id da agenda (vem do agenda_ver)"),
      id: z.string().describe("id do evento (vem do agenda_ver)"),
titulo: z.string().optional().describe("novo título; omitido = mantém"),
      inicio: z.string().optional().describe("novo início ISO (sem fuso = Brasília); omitido = mantém"),
      fim: z.string().optional().describe("novo fim; omitido = mantém (início sem fim mantém a duração)"),
      duracao_min: z.number().int().optional().describe("nova duração em minutos quando não há fim"),
      dia_inteiro: z.boolean().optional().describe("true = evento de dia inteiro"),
      descricao: z.string().optional().describe("'' apaga"),
      local: z.string().optional().describe("'' apaga"),
      convidados: z.array(z.string()).optional().describe("lista nova completa de e-mails"),
      meet: z.boolean().optional().describe("true = cria link do Meet se ainda não houver"),
    },
  },
  async ({ agenda, id, titulo, inicio, fim, duracao_min, dia_inteiro, descricao, local, convidados, meet }) => {
    try {
      const ev = await dsAgendaEditar(agenda, id, {
        titulo,
        inicio,
        fim,
        duracaoMin: duracao_min,
        diaInteiro: dia_inteiro,
        descricao,
        local,
        convidados,
        meet,
      });
      return ok({ editado: resumoParaIa(ev) }, "Evento editado no Google Agenda.");
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao editar o evento");
    }
  },
);

registrarTool(
  "agenda_apagar",
  {
    description:
      "Apaga um evento do Google Agenda. Só apague o que o operador pediu explicitamente. Se o evento tiver convidados, " +
      "o Google avisa o cancelamento por e-mail.",
    inputSchema: {
      agenda: z.string().describe("id da agenda (vem do agenda_ver)"),
      id: z.string().describe("id do evento (vem do agenda_ver)"),
    },
  },
  async ({ agenda, id }) => {
    try {
      await dsAgendaApagar(agenda, id);
      return ok({ apagado: id }, "Evento apagado do Google Agenda.");
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao apagar o evento");
    }
  },
);

registrarTool(
  "gerar_voz",
  {
    description:
      "Gera a skill de voz do operador (como ele escreve no WhatsApp) medindo as mensagens que ele mesmo digitou no " +
      "histórico do coletor: tamanho do balão, pontuação, abreviações, tratamento, aberturas, emoji, risada e exemplos " +
      "reais por situação, separados em modo trabalho e pessoal. O que a automação mandou fica de fora (campo `origem`; " +
      "WhatsApp Web e mensagens sem origem só contam antes do primeiro envio automático). " +
      "Use quando o operador pedir pra criar ou atualizar a voz dele, ou quando a skill de voz ainda for o molde com " +
      "placeholders. Devolve `skill` (o SKILL.md completo), `resumo` e `triagem` (cada chat, score e modo). Mostre o " +
      "resumo e a triagem ao operador; se ele disser que um chat está no modo errado, chame de novo com `trabalho`/" +
      "`pessoal`. Depois grave `skill` em ~/.claude/skills/<nome>/SKILL.md (e ~/.agents/skills/<nome>/ para Codex/" +
      "Qwen; no Antigravity, num plugin local) e, se o nome não for voz-do-operador, ponha WAC_SKILL_VOZ=<nome> no " +
      "env deste MCP. Nunca publique a skill: os exemplos são conversas reais. Só lê o histórico.",
    inputSchema: {
      antes: z.string().optional().describe("ISO: mensagens da conta SEM origem só contam antes desta data (a data em que a automação começou a enviar). Default: o primeiro envio automático registrado"),
      trabalho: z.array(z.string()).optional().describe("slugs que vão para o modo trabalho, por cima do score"),
      pessoal: z.array(z.string()).optional().describe("slugs que vão para o modo pessoal (amigo e família), por cima do score"),
      minimo: z.number().int().positive().optional().describe("mínimo de mensagens da pessoa para um chat entrar (default 25)"),
      nome: z.string().optional().describe("nome da skill gerada, kebab-case (default voz-do-operador)"),
    },
  },
  async ({ antes, trabalho, pessoal, minimo, nome }) => {
    try {
      if (antes && Number.isNaN(Date.parse(antes))) return fail("antes precisa ser uma data ISO");
      if (nome && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(nome)) return fail("nome precisa ser kebab-case");
      const r = await dsGerarVoz({
        ...(antes ? { antes: new Date(antes).toISOString() } : {}),
        ...(trabalho?.length ? { trabalho } : {}),
        ...(pessoal?.length ? { pessoal } : {}),
        ...(minimo ? { minimo } : {}),
        ...(nome ? { nome } : {}),
      });
      return text(r);
    } catch (e) {
      return fail(e instanceof Error ? e.message : "falha ao gerar a voz");
    }
  },
);

async function main() {
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  process.stderr.write(`MCP server falhou: ${err instanceof Error ? err.message : err}\n`);
  process.exit(1);
});
