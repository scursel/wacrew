import type { Contacts } from "./contacts";
import type { MessageView } from "./data";

/**
 * Uma DM pode existir em DOIS diretórios: `dm-<telefone>` e `dm-<lid>` (o
 * WhatsApp identifica o mesmo contato pelos dois, conforme o momento). O
 * reconciliador do coletor funde isso com o tempo, mas até lá quem lê um só
 * dos slugs perde metade da conversa. Aqui a leitura enxerga os dois.
 */

const DM = /^dm-(\d+)$/;
const PREFIXO = /^([a-z0-9][a-z0-9-]{0,30}[a-z0-9]|[a-z0-9])--/;

/** Separa o prefixo de linha (`<linha>--`) do slug puro; chave sem prefixo volta igual. */
function separarPrefixo(chave: string): { prefixo: string; puro: string } {
  const m = PREFIXO.exec(chave);
  return m ? { prefixo: m[0], puro: chave.slice(m[0].length) } : { prefixo: '', puro: chave };
}

/** Telefone canônico de um user-part: mapeado no sidecar, ou o próprio id se não for LID. */
type MapaContatos = Pick<Contacts, 'phones' | 'lids'>;

function telefoneDe(c: MapaContatos, userPart: string): string | null {
  const p = c.phones.get(userPart);
  if (p) return p;
  if (c.lids.has(userPart)) return null;
  return /^\d{8,}$/.test(userPart) ? userPart : null;
}

/**
 * Slugs de DM que são a MESMA pessoa que `slug` (telefone primeiro), limitados
 * aos que existem no coletor. Grupo, LID sem telefone conhecido ou slug sem
 * irmão devolvem só o próprio slug.
 */
export function slugsIrmaosDeDm(
  slug: string,
  c: MapaContatos,
  existentes: ReadonlySet<string>,
): string[] {
  const { prefixo, puro } = separarPrefixo(slug);
  const m = DM.exec(puro);
  if (!m?.[1]) return [slug];
  const tel = telefoneDe(c, m[1]);
  if (!tel) return [slug];
  const partes = new Set<string>([tel, m[1]]);
  for (const [userPart, phone] of c.phones) if (phone === tel) partes.add(userPart);
  const out = [...partes]
    .map((p) => `${prefixo}dm-${p}`)
    .filter((s) => s === slug || existentes.has(s));
  return out.length ? out : [slug];
}

/**
 * Slug que representa a conversa entre irmãos de DM: o do telefone (não é
 * LID conhecido e não aponta pra outro número), senão o menor — o mesmo
 * resultado em qualquer ordem.
 */
export function slugCanonicoDm(irmaos: string[], c: MapaContatos): string {
  for (const s of irmaos) {
    const { prefixo, puro } = separarPrefixo(s);
    const id = /^dm-(\d+)$/.exec(puro)?.[1];
    if (id && !c.lids.has(id) && (c.phones.get(id) ?? id) === id) return `${prefixo}${puro}`;
  }
  return [...irmaos].sort()[0] ?? '';
}

/**
 * Modo autônomo da conversa: vale se estiver ligado em qualquer irmão. A DM partida
 * (telefone × LID) pode ter gravado o autônomo só num dos lados.
 */
export function autonomoDosIrmaos(autonomo: Record<string, boolean | undefined>, irmaos: readonly string[]): boolean {
  return irmaos.some((s) => Boolean(autonomo[s]));
}

/** Junta várias listas por id (sem duplicar) e ordena por timestamp. */
export function fundirMensagens<T extends Pick<MessageView, 'id' | 'timestamp'>>(listas: T[][]): T[] {
  const porId = new Map<string, T>();
  for (const lista of listas) for (const m of lista) if (!porId.has(m.id)) porId.set(m.id, m);
  return [...porId.values()].sort((a, b) => (Date.parse(a.timestamp) || 0) - (Date.parse(b.timestamp) || 0));
}

/**
 * Mescla a cauda fresca do poll com o que já está na tela. `tail` vazio
 * (fusão transitória / reinício) NÃO zera a conversa — devolve `cur` intacto.
 * Com cauda, preserva o que é anterior ao início dela e funde por id.
 */
export function mesclarCaudaMensagens<T extends Pick<MessageView, 'id' | 'timestamp'>>(
  cur: T[],
  tail: T[],
): T[] {
  if (tail.length === 0) return cur;
  const ids = new Set(tail.map((m) => m.id));
  const kept = cur.filter((m) => !ids.has(m.id));
  const firstTailTs = tail[0]?.timestamp ?? '';
  const older = kept.filter((m) => m.timestamp <= firstTailTs);
  return fundirMensagens([older, tail]);
}
