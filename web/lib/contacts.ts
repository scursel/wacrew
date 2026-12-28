import { readdir, readFile, stat } from "node:fs/promises";
import { looksLikeRawId } from "./chat-contacts";
import { readTeam } from "./config";
import { linhasAtivas, type Linha } from "./linhas";
import { CONTACTS_FILE, TEAM_FILE, contactsFileDaLinha, dirDaLinha, registroDeLinhas, safeDataPathLinha } from "./paths";
import { remetenteDaLinha } from "./remetente";

export type Role = "me" | "team" | "client";

export interface Contacts {
  /** id (LID/número) -> nome. */
  names: Map<string, string>;
  /** O mesmo número pode ter nomes salvos diferentes em cada conta. */
  agendas?: ReadonlyMap<string, Agenda>;
  /** ids que são "você" (detectados pelas mensagens fromMe). */
  ownIds: Set<string>;
  /** ids marcados como time. */
  teamIds: Set<string>;
  /**
   * user-part (LID OU telefone) -> telefone real (só dígitos), do sidecar
   * `.contacts.json` do coletor. Vazio se o sidecar não existir (coletor antigo).
   */
  phones: Map<string, string>;
  /** user-parts que o sidecar conhece como LID (id de privacidade, não telefone). */
  lids: Set<string>;
  /** True se o sidecar `.contacts.json` foi carregado (coletor novo). */
  hasSidecar: boolean;
}

type Agenda = Pick<Contacts, "names" | "phones" | "lids">;

/** Entrada do sidecar de contatos escrito pelo coletor. */
interface SidecarEntry {
  phone?: string;
  lid?: string;
  name?: string;
}
interface ContactSidecar {
  version?: number;
  contacts?: Record<string, SidecarEntry>;
}

/**
 * Lê o sidecar `.contacts.json` (mapa LID↔telefone↔nome). Retorna mapas vazios
 * se o arquivo não existir/estiver corrompido — o painel segue funcionando.
 */
export async function readContactSidecar(linha?: string): Promise<{
  phones: Map<string, string>;
  names: Map<string, string>;
  lids: Set<string>;
  hasSidecar: boolean;
}> {
  const phones = new Map<string, string>();
  const names = new Map<string, string>();
  const lids = new Set<string>();
  try {
    // Sem linha = arquivo legado da padrão (comportamento atual); com linha,
    // o `.contacts.json` do DATA_DIR dela (mapa LID↔telefone é por conta).
    const arquivo = linha ? contactsFileDaLinha(linha) : CONTACTS_FILE;
    const raw = await readFile(arquivo, "utf8");
    const data = JSON.parse(raw) as ContactSidecar;
    for (const [key, entry] of Object.entries(data.contacts ?? {})) {
      if (!entry) continue;
      if (entry.phone) phones.set(key, entry.phone);
      if (isNomeLegivel(entry.name) && entry.name.trim() !== "Você") {
        const name = entry.name.trim();
        names.set(key, name);
        // Índices antigos podem ter só uma das chaves do contato.
        if (entry.phone && !names.has(entry.phone)) names.set(entry.phone, name);
        if (entry.lid && !names.has(entry.lid)) names.set(entry.lid, name);
      }
      // A chave é um LID quando o coletor a registrou como tal (entry.lid === key).
      if (entry.lid && entry.lid === key) lids.add(key);
    }
    return { phones, names, lids, hasSidecar: true };
  } catch {
    /* sem sidecar (coletor antigo) ou JSON inválido — fallback silencioso */
    return { phones, names, lids, hasSidecar: false };
  }
}

/** Telefone real (user-part) de um id, ou null se desconhecido. */
export function phoneOf(c: Contacts, id: string): string | null {
  return c.phones.get(id) ?? null;
}

/**
 * JID de DM pronto para envio (`<telefone>@s.whatsapp.net`), ou null quando o
 * telefone real não é conhecido (id é só um LID sem mapeamento). Nunca devolve
 * um jid com LID embutido — isso geraria um destino inválido.
 */
export function dmJidOf(c: Contacts, id: string): string | null {
  // 1) Telefone real conhecido pelo sidecar (cobre id=LID e id=telefone).
  const mapped = c.phones.get(id);
  if (mapped) return `${mapped}@s.whatsapp.net`;
  // 2) Sidecar diz que esse id é um LID sem telefone resolvido → sem DM.
  if (c.lids.has(id)) return null;
  // 3) Sem sidecar (coletor antigo): mantém o comportamento anterior (id = número).
  //    Com sidecar mas id desconhecido: assume telefone só se parecer número.
  if (!c.hasSidecar) return /^\d{6,}$/.test(id) ? `${id}@s.whatsapp.net` : null;
  return /^\d{6,}$/.test(id) ? `${id}@s.whatsapp.net` : null;
}

/** user-part de um jid: 250...@lid -> 250..., 55..:12@s.. -> 55.. */
export function numberFromJid(jid: string): string {
  return (jid.split("@")[0] ?? "").split(":")[0] ?? "";
}

/**
 * jid para ENVIAR uma DM, resolvendo o user-part pelo sidecar — usado pelo
 * `responder` do MCP. Crítico: um LID (ex.: `100000000000001`) NÃO é telefone;
 * montar `<lid>@s.whatsapp.net` gera destino inexistente (a mensagem some sem erro).
 *  - telefone real conhecido (LID mapeado ou já-telefone) → `<phone>@s.whatsapp.net`;
 *  - LID conhecido sem telefone                            → `<lid>@lid` (destino válido);
 *  - só dígitos, sem nada no sidecar                       → `<num>@s.whatsapp.net`;
 *  - senão                                                 → null (não envia às cegas).
 * Difere de `dmJidOf` (conservador, nunca devolve `@lid`); aqui o `@lid` é um
 * destino de envio válido e comprovado.
 */
export function sendableDmJid(c: Contacts, userPart: string): string | null {
  const phone = c.phones.get(userPart);
  if (phone) return `${phone}@s.whatsapp.net`;
  if (c.lids.has(userPart)) return `${userPart}@lid`;
  if (/^\d{8,}$/.test(userPart)) return `${userPart}@s.whatsapp.net`;
  return null;
}

export function roleOf(c: Contacts, id: string): Role {
  if (c.ownIds.has(id)) return "me";
  if (c.teamIds.has(id)) return "team";
  return "client";
}

// ---------- Meu time: uma pessoa, vários ids ----------

/**
 * Chave da pessoa: o telefone que o sidecar liga ao id, ou o próprio id. O
 * WhatsApp identifica a mesma pessoa pelo LID e pelo telefone, conforme o
 * momento; os dois dão a mesma chave.
 */
export function pessoaDe(c: Pick<Contacts, "phones">, id: string): string {
  return c.phones.get(id) ?? id;
}

/** Todos os ids conhecidos das pessoas dadas: a própria chave e os ids que o sidecar liga a ela. */
function idsDasPessoas(c: Pick<Contacts, "phones">, pessoas: ReadonlySet<string>): Set<string> {
  const ids = new Set(pessoas);
  for (const [id, tel] of c.phones) if (pessoas.has(tel)) ids.add(id);
  return ids;
}

/** Ids marcados expandidos para todos os ids das mesmas pessoas. */
function timeExpandido(c: Pick<Contacts, "phones">, marcados: readonly string[]): Set<string> {
  return idsDasPessoas(c, new Set(marcados.map((id) => pessoaDe(c, id))));
}

/**
 * O que gravar no `.team.json` ao marcar ou desmarcar `id`: todos os ids
 * conhecidos de cada pessoa que fica no time. A fila do coletor compara o id
 * exato do remetente, então a pessoa vai inteira para o arquivo.
 */
export function timeAlternado(
  c: Pick<Contacts, "phones">,
  marcados: readonly string[],
  id: string,
  team: boolean,
): string[] {
  const pessoas = new Set(marcados.map((m) => pessoaDe(c, m)));
  if (team) pessoas.add(pessoaDe(c, id));
  else pessoas.delete(pessoaDe(c, id));
  return [...idsDasPessoas(c, pessoas)];
}

export interface PessoaDoTime {
  /** Chave da pessoa (telefone quando conhecido); é o que a tela manda ao marcar. */
  id: string;
  /** Todos os ids com que ela aparece nas conversas. */
  ids: string[];
  name: string;
  role: "team" | "client";
}

/** Nome legível da pessoa: o primeiro que não é só número. */
function nomeDaPessoa(c: Contacts, ids: readonly string[]): string {
  const nomes = ids.map((id) => c.names.get(id) ?? id);
  return nomes.find((n) => !/^\d+$/.test(n)) ?? nomes[0] ?? "";
}

/** Uma linha por pessoa (LID e telefone juntos), sem você. */
export function pessoasDoTime(c: Contacts): PessoaDoTime[] {
  const grupos = new Map<string, string[]>();
  for (const id of c.names.keys()) {
    const chave = pessoaDe(c, id);
    const ids = grupos.get(chave);
    if (ids) ids.push(id);
    else grupos.set(chave, [id]);
  }
  const linhas: PessoaDoTime[] = [];
  for (const [chave, todos] of grupos) {
    // Só o id que conta como você sai; a pessoa segue pelos outros.
    const ids = todos.filter((id) => !c.ownIds.has(id));
    if (ids.length === 0) continue;
    const noTime = c.teamIds.has(chave) || ids.some((id) => c.teamIds.has(id));
    linhas.push({ id: chave, ids, name: nomeDaPessoa(c, ids), role: noTime ? "team" : "client" });
  }
  return linhas.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function nameOf(c: Contacts, id: string): string {
  return c.names.get(id) ?? id;
}

/** Troca @id -> @você / @nome no texto (para o que a IA lê). */
export function resolveMentions(text: string, c: Contacts): string {
  return text.replace(/@(\d{6,})/g, (_full, num: string) =>
    c.ownIds.has(num) ? "@você" : `@${c.names.get(num) ?? num}`,
  );
}

/**
 * Varre todos os grupos e monta o mapa de contatos: id->nome, quem é você
 * (fromMe) e quem está no time (config). Base para papel (me/team/client).
 *
 * O índice pesado (messages.jsonl + .contacts.json) é cacheado separadamente de
 * .team.json, para que alternar alguém em "Meu time" nunca precise reler todos
 * os históricos do disco.
 */
interface BaseContactsCache {
  assinaturaBase: string;
  names: Map<string, string>;
  agendas: Map<string, Agenda>;
  ownIds: Set<string>;
  sidecar: Awaited<ReturnType<typeof readContactSidecar>>;
}

let memoBase: BaseContactsCache | null = null;
let memoFinal: { assinaturaBase: string; assinaturaTeam: string; valor: Contacts } | null = null;

async function statAssinatura(caminho: string): Promise<string> {
  try {
    const s = await stat(caminho);
    return `${caminho}:${s.mtimeMs}:${s.size}`;
  } catch {
    return `${caminho}:-`;
  }
}

/**
 * Retrato dos arquivos de mensagens + sidecar (mtime e tamanho). Igual ao da
 * última montagem = nada mudou nos chats, sem reler messages.jsonl.
 */
interface ChatEnumerado {
  linha: Linha;
  slug: string;
}

/** Varre o DATA_DIR de cada linha ativa (a pasta `linhas/` da padrão não é conversa). */
async function enumerarChats(registro = registroDeLinhas()): Promise<{ registro: ReturnType<typeof registroDeLinhas>; chats: ChatEnumerado[] }> {
  const chats: ChatEnumerado[] = [];
  for (const linha of linhasAtivas(registro)) {
    try {
      const entries = await readdir(dirDaLinha(linha.id, registro), { withFileTypes: true });
      for (const d of entries) {
        if (!d.isDirectory() || d.name.startsWith('.')) continue;
        if (linha.padrao && d.name === 'linhas') continue;
        chats.push({ linha, slug: d.name });
      }
    } catch {
      /* linha sem pasta ainda */
    }
  }
  return { registro, chats };
}

async function assinaturaBaseDosArquivos(chats: ChatEnumerado[], registro: ReturnType<typeof registroDeLinhas>): Promise<string> {
  const caminhos = [
    ...chats.map((c) => safeDataPathLinha(c.linha.id, c.slug, "messages.jsonl")),
    ...linhasAtivas(registro).map((l) => contactsFileDaLinha(l.id)),
  ];
  const partes = await Promise.all(caminhos.map(statAssinatura));
  return partes.join("|");
}

/** O que um histórico contribui ao índice: primeiro nome qualquer por id, primeiro nome real por id, e os ids "você". */
interface ExtratoChat {
  qualquer: Map<string, string>;
  real: Map<string, string>;
  own: Set<string>;
}

const extratosPorArquivo = new Map<string, { mtimeMs: number; size: number; valor: ExtratoChat }>();

/** Extrato de contatos de um messages.jsonl, guardado por (mtime, size): sem mudança, sem releitura. */
async function extratoDoChat(caminho: string): Promise<ExtratoChat | null> {
  let st: Awaited<ReturnType<typeof stat>>;
  try {
    st = await stat(caminho);
  } catch {
    extratosPorArquivo.delete(caminho);
    return null;
  }
  const guardado = extratosPorArquivo.get(caminho);
  if (guardado && guardado.mtimeMs === st.mtimeMs && guardado.size === st.size) return guardado.valor;

  let raw: string;
  try {
    raw = await readFile(caminho, "utf8");
  } catch {
    return null;
  }
  const qualquer = new Map<string, string>();
  const real = new Map<string, string>();
  const own = new Set<string>();
  for (const line of raw.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const m = JSON.parse(trimmed) as {
        sender?: string;
        senderName?: string;
        fromMe?: boolean;
        groupJid?: string;
      };
      const jid = remetenteDaLinha(m) ?? "";
      // Ignora remetentes que caíram no jid do grupo (não são pessoas).
      if (jid.endsWith("@g.us")) continue;
      const num = numberFromJid(jid);
      if (!num) continue;
      if (m.senderName && m.senderName !== "Você") {
        if (!real.has(num)) real.set(num, m.senderName);
        if (!qualquer.has(num)) qualquer.set(num, m.senderName);
      } else if (!qualquer.has(num)) {
        qualquer.set(num, m.senderName ?? num);
      }
      if (m.fromMe) own.add(num);
    } catch {
      /* linha corrompida */
    }
  }
  const valor = { qualquer, real, own };
  extratosPorArquivo.set(caminho, { mtimeMs: st.mtimeMs, size: st.size, valor });
  return valor;
}

export async function buildContacts(): Promise<Contacts> {
  const { registro, chats } = await enumerarChats();

  const [assinaturaBase, assinaturaTeam] = await Promise.all([
    assinaturaBaseDosArquivos(chats, registro),
    statAssinatura(TEAM_FILE),
  ]);

  if (memoFinal?.assinaturaBase === assinaturaBase && memoFinal.assinaturaTeam === assinaturaTeam) {
    return memoFinal.valor;
  }

  let base = memoBase && memoBase.assinaturaBase === assinaturaBase ? memoBase : null;
  if (!base) {
    const names = new Map<string, string>();
    const ownIds = new Set<string>();

    // Incremental (etapa 3): o extrato de cada histórico fica guardado por
    // (mtime, size) — mudou UM chat, só ele é relido; os demais reaproveitam.
    const caminhosAtuais = new Set<string>();
    for (const { linha, slug } of chats) {
      const caminho = safeDataPathLinha(linha.id, slug, "messages.jsonl");
      caminhosAtuais.add(caminho);
      const extrato = await extratoDoChat(caminho);
      if (!extrato) continue;
      for (const [num, nome] of extrato.qualquer) if (!names.has(num)) names.set(num, nome);
      // Nome real tem prioridade sobre "Você"/número, em qualquer chat.
      for (const [num, nome] of extrato.real) names.set(num, nome);
      for (const num of extrato.own) ownIds.add(num);
    }
    if (extratosPorArquivo.size > caminhosAtuais.size + 1024) {
      for (const caminho of [...extratosPorArquivo.keys()]) {
        if (!caminhosAtuais.has(caminho)) extratosPorArquivo.delete(caminho);
      }
    }

    // Enriquece com o sidecar do coletor de cada linha (telefone real + nome
    // melhor). O mapa LID↔telefone é por conta: funde os de todas as linhas
    // ativas; em conflito de id, a padrão vence (fundida por último).
    const fundido = {
      phones: new Map<string, string>(),
      names: new Map<string, string>(),
      lids: new Set<string>(),
      hasSidecar: false,
    };
    const agendas = new Map<string, Agenda>();
    const ordemFusao = [...linhasAtivas(registro).filter((l) => !l.padrao), ...linhasAtivas(registro).filter((l) => l.padrao)];
    for (const linha of ordemFusao) {
      const sc = await readContactSidecar(linha.id);
      agendas.set(linha.id, sc);
      for (const [id, phone] of sc.phones) fundido.phones.set(id, phone);
      for (const [id, name] of sc.names) fundido.names.set(id, name);
      for (const id of sc.lids) fundido.lids.add(id);
      fundido.hasSidecar = fundido.hasSidecar || sc.hasSidecar;
    }
    const sidecar = fundido;
    // Nomes do sidecar têm prioridade (vêm de name/notify/verifiedName do WhatsApp).
    for (const [id, name] of sidecar.names) names.set(id, name);

    base = { assinaturaBase, names, ownIds, sidecar, agendas };
    memoBase = base;
  }

  // Quem foi marcado por um id só (o LID, por exemplo) também é do time pelo outro.
  const teamIds = timeExpandido(base.sidecar, await readTeam());
  const valor: Contacts = {
    names: base.names,
    agendas: base.agendas,
    ownIds: base.ownIds,
    teamIds,
    phones: base.sidecar.phones,
    lids: base.sidecar.lids,
    hasSidecar: base.sidecar.hasSidecar,
  };
  memoFinal = { assinaturaBase, assinaturaTeam, valor };
  return valor;
}

/**
 * Contatos de UMA conversa (etapa 2 do plano de latência): nomes e "você" dos
 * registros dela + o sidecar LID↔telefone da linha + o time marcado. É o
 * subconjunto de `buildContacts` de que nome/prévia/papel desta conversa
 * precisam — sem ler o histórico de todas as outras. Para quem escreveu nela,
 * o `senderName` das próprias mensagens e o sidecar são as mesmas fontes do
 * índice global.
 */
export async function contatosDaConversa(
  linhaId: string,
  registros: ReadonlyArray<{ sender?: string; senderName?: string; fromMe?: boolean; groupJid?: string }>,
): Promise<Contacts> {
  const names = new Map<string, string>();
  const ownIds = new Set<string>();
  for (const r of registros) {
    const jid = remetenteDaLinha(r) ?? "";
    if (jid.endsWith("@g.us")) continue;
    const num = numberFromJid(jid);
    if (!num) continue;
    if (r.senderName && r.senderName !== "Você") names.set(num, r.senderName);
    else if (!names.has(num)) names.set(num, r.senderName ?? num);
    if (r.fromMe) ownIds.add(num);
  }
  const sidecar = await readContactSidecar(linhaId);
  for (const [id, name] of sidecar.names) names.set(id, name);
  return {
    names,
    agendas: new Map([[linhaId, sidecar]]),
    ownIds,
    teamIds: timeExpandido(sidecar, await readTeam()),
    phones: sidecar.phones,
    lids: sidecar.lids,
    hasSidecar: sidecar.hasSidecar,
  };
}

/** Formata telefone BR (55 + DDD + número) como +55 DD 9XXXX-XXXX; outros saem com "+". */
export function formatPhoneBR(digits: string): string {
  const m = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  if (m) return `+55 ${m[1]} ${m[2]}-${m[3]}`;
  return `+${digits}`;
}

/** true se o texto serve como nome de exibição (não é placeholder nem id). */
function isNomeLegivel(s: string | undefined | null): s is string {
  const t = typeof s === 'string' ? s.trim() : '';
  return t.length > 0 && t !== 'desconhecido' && !looksLikeRawId(t);
}

/**
 * Nome de exibição que NUNCA vaza id cru nem "desconhecido" pra UI:
 * senderName legível → nome do índice de contatos → telefone formatado →
 * "Contato". Usar em card, preview e sidebar.
 */
export function displayNameOf(c: Agenda, senderName: string, id: string): string {
  if (isNomeLegivel(senderName)) return senderName.trim();

  // O índice é montado das mensagens — pode estar contaminado com o mesmo
  // placeholder/id cru que estamos evitando; valida antes de usar.
  const known = c.names.get(id);
  if (isNomeLegivel(known)) return known;

  const phone = c.phones.get(id);
  if (phone) {
    // O índice de nomes costuma estar pela forma do telefone (o LID aponta para ele), não pelo id.
    const pelo = c.names.get(phone);
    if (isNomeLegivel(pelo)) return pelo;
    return formatPhoneBR(phone);
  }
  // id que já é um telefone plausível (não LID): mostra formatado.
  if (/^\d{10,15}$/.test(id) && !c.lids.has(id)) {
    return formatPhoneBR(id);
  }
  return 'Contato';
}

/** O perfil da mensagem é a reserva quando a agenda desta linha não conhece a DM. */
export function nomeDaDm(c: Contacts, linha: string, id: string, perfil: string): string {
  const agenda = c.agendas?.get(linha) ?? c;
  const nome = agenda.names.get(id) ?? agenda.names.get(agenda.phones.get(id) ?? "");
  return displayNameOf(agenda, nome ?? (perfil === 'Você' ? '' : perfil), id);
}
