import { type Contacts, buildContacts, displayNameOf, numberFromJid, roleOf } from "./contacts";
import { type GroupSummary, type MessageView, chaveDoGrupo, listGroups, readGroupRecords } from "./data";
import { fundirMensagens } from "./dm-irmaos";
import { idDaLinhaPadrao, type RegistroLinhas } from "./linhas";
import { registroDeLinhas } from "./paths";
import { type SlaBand, aguardandoValido, buildSlaInfo } from "./sla";
import { readTriage, temMensagemNova, type TriageState, vistoEfetivo } from "./triage";
import { lerBaseline } from "./triage-baseline";

/** Por que um grupo aparece na caixa de entrada. Ordem = prioridade visual. */
export type InboxReason = "client-waiting" | "mentioned";

export interface InboxItem {
  /** Chave canônica da conversa (`<linha>--<slug>` fora da padrão). */
  slug: string;
  /** Linha da conversa (multi-linha). */
  linha?: string;
  groupName: string;
  reason: InboxReason;
  /** Prévia curta do que disparou o item (texto ou rótulo de mídia). */
  preview: string;
  /** Quem escreveu a mensagem-gatilho (nome de exibição). */
  who: string;
  /** ISO timestamp da mensagem-gatilho (base do "resolvido"). */
  timestamp: string;
  // ── SLA / urgência ─────────────────────────────────────────────────────────
  /** ISO timestamp da 1ª mensagem do cliente não respondida (base da urgência). */
  waitingSince: string;
  /** Milissegundos de espera calculados server-side (agora − waitingSince). */
  waitingMs: number;
  /** Faixa de urgência: fresh < mild < warm < hot. */
  band: SlaBand;
  /** Rótulo relativo em pt-BR: "há 3h", "há 2 dias". */
  waitingLabel: string;
  /** true quando a última msg-gatilho é posterior ao visto efetivo (ou markedUnread). Só com priorizarNovas. */
  temNova?: boolean;
  /** Ms desde a última mensagem-gatilho (agora − timestamp). */
  ultimaMsgMs?: number;
}

const TYPE_LABEL: Record<string, string> = {
  audio: "áudio",
  image: "imagem",
  video: "vídeo",
  gif: "GIF",
  document: "documento",
  sticker: "figurinha",
};

/** Prévia curta de uma mensagem: texto/transcrição ou rótulo de mídia. */
function previewOf(m: MensagemAvaliavel): string {
  const body = m.text?.trim() || m.transcript?.trim() || "";
  if (body) return body.length > 120 ? `${body.slice(0, 117)}…` : body;
  return m.type !== "text" ? `[${TYPE_LABEL[m.type] ?? m.type}]` : "";
}

/** true se o texto menciona algum dos ids que são "você" (@<ownId>). */
function mentionsMe(text: string, ownIds: Set<string>): boolean {
  for (const match of text.matchAll(/@(\d{6,})/g)) {
    const num = match[1];
    if (num && ownIds.has(num)) return true;
  }
  return false;
}

/**
 * Tipo interno de resultado da avaliação (antes de calcular SLA).
 * waitingSince = timestamp ISO da 1ª mensagem do cliente sem resposta.
 */
export interface GroupVerdict {
  reason: InboxReason;
  preview: string;
  who: string;
  /** ISO da mensagem-gatilho (a mais recente sem resposta). */
  timestamp: string;
  /** ISO da 1ª mensagem do cliente ainda não respondida (início da espera). */
  waitingSince: string;
}

/**
 * Decide se um grupo "pede atenção" e por quê, olhando suas mensagens.
 *
 * Heurística (deliberadamente simples e honesta — sem NLP):
 *
 * - **cliente aguardando**: a última mensagem do grupo é de um cliente
 *   (roleOf === "client") e nenhuma mensagem sua (fromMe) veio depois.
 *   waitingSince = timestamp da PRIMEIRA mensagem do cliente nessa sequência
 *   ininterrupta sem resposta (= início real da espera, não só a última msg).
 *
 * - **você foi mencionado**: existe um @você sem resposta sua depois — alguém
 *   te citou e você ainda não escreveu nada após a citação.
 *   waitingSince = timestamp da menção mais recente não respondida.
 *
 * Limitações conhecidas: não entende o teor (um "obrigado!" do cliente conta
 * como "aguardando"); "respondeu" = qualquer fromMe posterior, não só um reply
 * direto; mídia sem transcrição entra como "[áudio]" etc. Comece honesto: é um
 * radar de "tem coisa parada", não um classificador de intenção.
 */
export type MensagemAvaliavel = Pick<
  MessageView,
  'sender' | 'senderName' | 'timestamp' | 'text' | 'type' | 'fromMe' | 'deleted'
> & { transcript?: string | null };

/**
 * O que conta para "cliente aguardando": só o que a IA de classificação lê
 * (mesmo filtro de `historicoDaConversa`). Ligação perdida, mensagem apagada
 * e texto vazio não podem abrir uma espera — senão a fila enxerga uma data
 * que o classificador ignora e reclassifica a conversa a cada poll.
 */
function contaPraEspera(m: MensagemAvaliavel): boolean {
  if (m.deleted || m.type === "call") return false;
  if (m.type === "text" && !m.text?.trim()) return false;
  return true;
}

export function evaluateGroup(
  messages: MensagemAvaliavel[],
  contacts: Contacts,
): GroupVerdict | null {
  const validas = messages.filter(contaPraEspera);
  if (validas.length === 0) return null;

  // Índice da última mensagem sua — tudo depois dela está "sem resposta".
  let lastMine = -1;
  for (let i = validas.length - 1; i >= 0; i--) {
    if (validas[i]?.fromMe) {
      lastMine = i;
      break;
    }
  }

  const last = validas[validas.length - 1];
  if (!last) return null;
  const lastIsMine = lastMine === validas.length - 1;

  // 1) Cliente aguardando: última mensagem é de cliente e não respondi depois.
  if (!lastIsMine && roleOf(contacts, numberFromJid(last.sender)) === "client") {
    // Encontra a PRIMEIRA mensagem do cliente nessa sequência sem resposta.
    // Caminha de trás para frente a partir de lastMine+1 até encontrar uma
    // mensagem que não seja de cliente (ou chegar ao início).
    let waitingSince = last.timestamp; // fallback = última msg
    for (let i = lastMine + 1; i < validas.length; i++) {
      const m = validas[i];
      if (!m || m.fromMe) break; // deveria ser impossível aqui, mas garante
      // Só conta mensagens de cliente como "início da espera"
      if (roleOf(contacts, numberFromJid(m.sender)) === "client") {
        waitingSince = m.timestamp;
        break; // a mais antiga nessa sequência
      }
    }
    return {
      reason: "client-waiting",
      preview: previewOf(last),
      who: displayNameOf(contacts, last.senderName, numberFromJid(last.sender)),
      timestamp: last.timestamp,
      waitingSince,
    };
  }

  // 2) Você foi mencionado e não respondeu: procura a menção mais recente
  //    que esteja depois da sua última mensagem.
  for (let i = validas.length - 1; i > lastMine; i--) {
    const m = validas[i];
    if (!m || m.fromMe) continue;
    if (m.text && mentionsMe(m.text, contacts.ownIds)) {
      return {
        reason: "mentioned",
        preview: previewOf(m),
        who: displayNameOf(contacts, m.senderName, numberFromJid(m.sender)),
        timestamp: m.timestamp,
        // Para menções, a espera começa na mensagem da menção em si.
        waitingSince: m.timestamp,
      };
    }
  }

  return null;
}

/**
 * Varre todos os grupos monitorados (pulando silenciados) e devolve a lista
 * ordenada por **urgência real**: quem está esperando há mais tempo aparece
 * primeiro (waitingMs decrescente). Itens cujo timestamp já foi marcado
 * "resolvido" no grupo (resolved[slug] >= timestamp) são descartados.
 *
 * Regra de ordenação:
 *   1. Todos os itens (client-waiting e mentioned) são ordenados por
 *      waitingMs decrescente — quem espera há mais tempo aparece no topo.
 *   2. Menções não têm prioridade artificial sobre client-waiting: o que importa
 *      é o tempo de espera, seja qual for o motivo. A exceção seria um empate
 *      exato de ms (raro), onde 'mentioned' sobe por ser mais urgente para o
 *      operador (te citou nominalmente). Na prática, o tempo domina.
 *
 * Isso inverte a ordenação anterior (mais-recente primeiro), que colocava o
 * cliente mais recente no topo e afundava o mais antigo — urgência invertida.
 */
export interface OpcoesInbox {
  /** Só estes chats entram (os demais nem são lidos). */
  slugs?: ReadonlySet<string>;
  /** Não aplica o "silenciado" do dono (a fila de quem atende não some por ele). */
  ignorarSilenciados?: boolean;
  /**
   * Slug canônico de cada chat: os que caem no mesmo (DM partida em telefone ×
   * LID) são avaliados como uma conversa só e viram um item.
   */
  canonicoDe?: (slug: string) => string;
  /** Lista de conversas já lida nesta requisição: evita varrer os chats de novo. */
  grupos?: GroupSummary[];
  /**
   * Ativa temNova/ultimaMsgMs, reativa espera > 30d pela última msg e ordena
   * novas no topo. Default false — Escritório 2D e MCP ficam iguais.
   */
  priorizarNovas?: boolean;
}

/** Ordena itens: com priorizarNovas, novas no topo por instante; senão waitingMs desc + menção. */
export function compararInboxItens(
  a: Pick<InboxItem, "temNova" | "timestamp" | "waitingMs" | "reason">,
  b: Pick<InboxItem, "temNova" | "timestamp" | "waitingMs" | "reason">,
  priorizarNovas?: boolean,
): number {
  if (priorizarNovas && Boolean(a.temNova) !== Boolean(b.temNova)) return a.temNova ? -1 : 1;
  if (priorizarNovas && a.temNova && b.temNova) {
    const d = (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0);
    if (d !== 0) return d;
  }
  const diff = b.waitingMs - a.waitingMs;
  if (diff !== 0) return diff;
  if (a.reason === "mentioned" && b.reason !== "mentioned") return -1;
  if (b.reason === "mentioned" && a.reason !== "mentioned") return 1;
  return 0;
}

/**
 * Monta um InboxItem a partir do veredicto já calculado (puro).
 * Sem priorizarNovas: mesma filtragem de 30d pela espera. Com priorizarNovas:
 * reativa pela última msg e calcula temNova via vistoEfetivo dos irmãos.
 */
export function itemDaConversa(p: {
  slug: string;
  grupo: Pick<GroupSummary, "name" | "linha">;
  verdict: GroupVerdict;
  chavesVisto: readonly string[];
  resolvedAt: string;
  triage: Pick<TriageState, "lastSeen" | "markedUnread">;
  baseline: string | null;
  now: number;
  priorizarNovas: boolean;
}): InboxItem | null {
  // Comparação já existente (texto): só movida para cá — ver item 7 dos ajustes pós-174e009.
  if (p.resolvedAt && p.resolvedAt >= p.verdict.timestamp) return null;

  const sla = buildSlaInfo(p.verdict.waitingSince, p.now);
  const ultimaMsgMs = Math.max(0, p.now - new Date(p.verdict.timestamp).getTime());
  if (!aguardandoValido(p.priorizarNovas ? ultimaMsgMs : sla.waitingMs)) return null;

  let temNova: boolean | undefined;
  if (p.priorizarNovas) {
    const vistoEm = vistoEfetivo(p.triage.lastSeen, p.chavesVisto, p.baseline);
    const markedUnread = p.chavesVisto.some((k) => Boolean(p.triage.markedUnread[k]));
    temNova = temMensagemNova({ ultimaMsgEm: p.verdict.timestamp, vistoEm, markedUnread });
  }

  return {
    slug: p.slug,
    ...(p.grupo.linha ? { linha: p.grupo.linha } : {}),
    groupName: p.grupo.name,
    reason: p.verdict.reason,
    preview: p.verdict.preview,
    who: p.verdict.who,
    timestamp: p.verdict.timestamp,
    waitingSince: sla.waitingSince,
    waitingMs: sla.waitingMs,
    band: sla.band,
    waitingLabel: sla.label,
    ultimaMsgMs,
    ...(p.priorizarNovas ? { temNova } : {}),
  };
}

/**
 * Índice chave-completa → irmãos de DM na mesma linha (incluindo a própria).
 * Puro quando recebe `registro`; consulta sempre pela chave completa.
 */
export function indiceIrmaosDm(
  groups: ReadonlyArray<Pick<GroupSummary, "slug" | "linha"> & { chave?: string }>,
  contacts: Pick<Contacts, "phones" | "lids">,
  registro: RegistroLinhas = registroDeLinhas(),
): Map<string, string[]> {
  const porPessoa = new Map<string, string[]>();
  for (const g of groups) {
    const m = /^dm-(.+)$/.exec(g.slug);
    if (!m) continue;
    const id = m[1]!;
    const tel =
      contacts.phones.get(id) ?? (contacts.lids.has(id) ? null : /^\d{8,}$/.test(id) ? id : null);
    if (!tel) continue;
    const chave = chaveDoGrupo(g, registro);
    const interna = `${g.linha ?? idDaLinhaPadrao(registro)}|${tel}`;
    const lista = porPessoa.get(interna);
    if (lista) lista.push(chave);
    else porPessoa.set(interna, [chave]);
  }
  const indice = new Map<string, string[]>();
  for (const lista of porPessoa.values()) {
    for (const chave of lista) indice.set(chave, lista);
  }
  return indice;
}

/** Junta os candidatos pela conversa (`canonicoDe`), na ordem em que aparecem. */
export function agruparConversas<T extends { slug: string }>(
  candidatos: T[],
  canonicoDe: (slug: string) => string = (s) => s,
): Array<{ slug: string; membros: T[] }> {
  const porSlug = new Map<string, T[]>();
  for (const c of candidatos) {
    // A chave de agrupamento é a CHAVE da conversa: o mesmo slug puro em
    // outra linha é outra conversa e nunca funde (multi-linha, fatia 6).
    const k = canonicoDe((c as unknown as GroupSummary).chave ?? c.slug);
    porSlug.set(k, [...(porSlug.get(k) ?? []), c]);
  }
  return [...porSlug].map(([slug, membros]) => ({ slug, membros }));
}

/** Avalia a conversa com os registros de todos os seus slugs fundidos por id. */
export function avaliarConversa<T extends MensagemAvaliavel & { id: string }>(
  listas: T[][],
  contacts: Contacts,
): GroupVerdict | null {
  return evaluateGroup(listas.length === 1 ? (listas[0] ?? []) : fundirMensagens(listas), contacts);
}

/** Chats que a fila avalia: o recorte pedido, menos os silenciados (salvo se ignorados). */
export function candidatosDoInbox<T extends { slug: string }>(
  groups: T[],
  muted: Record<string, boolean | undefined>,
  opts: OpcoesInbox = {},
): T[] {
  // F4: só a CHAVE completa libera — slug puro da outra linha nunca entra
  // (a chave da padrão já é o slug puro, então não há fallback legítimo).
  return groups.filter(
    (g) =>
      (!opts.slugs || opts.slugs.has(chaveDoGrupo(g as unknown as GroupSummary))) &&
      (opts.ignorarSilenciados || !muted[chaveDoGrupo(g as unknown as GroupSummary)]),
  );
}

/**
 * Veredicto por conversa, guardado pela identidade dos registros (o cache por
 * stat devolve o mesmo array enquanto o arquivo não muda) e dos contatos (o
 * índice devolve o mesmo objeto enquanto nada muda). Sem mudança nos dois,
 * a avaliação não roda de novo — a fila só recalcula o que mudou (etapa 3).
 */
const vereditosGuardados = new Map<
  string,
  { registros: ReadonlyArray<unknown>; contatos: Contacts; valor: GroupVerdict | null }
>();

function veredictoDaConversa<T extends MensagemAvaliavel & { id: string }>(
  chave: string,
  listas: T[][],
  contacts: Contacts,
): GroupVerdict | null {
  const guardado = vereditosGuardados.get(chave);
  if (
    guardado &&
    guardado.contatos === contacts &&
    guardado.registros.length === listas.length &&
    guardado.registros.every((r, i) => r === listas[i])
  ) {
    return guardado.valor;
  }
  const valor = avaliarConversa(listas, contacts);
  if (vereditosGuardados.size > 8192) vereditosGuardados.clear();
  vereditosGuardados.set(chave, { registros: [...listas], contatos: contacts, valor });
  return valor;
}

export async function buildInbox(opts: OpcoesInbox = {}): Promise<InboxItem[]> {
  const now = Date.now(); // calculado uma vez, server-side
  const priorizarNovas = Boolean(opts.priorizarNovas);
  const [groups, contacts, triage, baseline] = await Promise.all([
    opts.grupos ?? listGroups(),
    buildContacts(),
    readTriage(),
    // Só lê baseline quando a fila do painel pede priorizarNovas (economiza stat).
    priorizarNovas ? lerBaseline() : Promise.resolve(null),
  ]);

  const candidates = candidatosDoInbox(groups, triage.muted, opts);
  const irmaosPorChave = priorizarNovas ? indiceIrmaosDm(groups, contacts) : null;

  const items = await Promise.all(
    agruparConversas(candidates, opts.canonicoDe).map(async ({ slug, membros }) => {
      const listas = await Promise.all(membros.map((m) => readGroupRecords(chaveDoGrupo(m as GroupSummary))));
      const chaveVeredicto = `${slug}|${membros.map((m) => chaveDoGrupo(m as GroupSummary)).join(",")}`;
      const verdict = veredictoDaConversa(chaveVeredicto, listas, contacts);
      if (!verdict) return null;
      const g = membros.find((m) => chaveDoGrupo(m as GroupSummary) === slug) ?? membros[0];
      if (!g) return null;

      // Resolvido até aqui? (lastResolved >= timestamp do gatilho) → some.
      const resolvedAt = membros.map((m) => triage.resolved[chaveDoGrupo(m as GroupSummary)] ?? "").reduce((a, b) => (b > a ? b : a), "");
      const chavesMembros = membros.map((m) => chaveDoGrupo(m as GroupSummary));
      const chavesVisto = [
        ...new Set([...chavesMembros, ...chavesMembros.flatMap((k) => irmaosPorChave?.get(k) ?? [])]),
      ];

      return itemDaConversa({
        slug,
        grupo: g,
        verdict,
        chavesVisto,
        resolvedAt,
        triage,
        baseline,
        now,
        priorizarNovas,
      });
    }),
  );

  return items
    .filter((it): it is InboxItem => it !== null)
    .sort((a, b) => compararInboxItens(a, b, priorizarNovas));
}
