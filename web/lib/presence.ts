import { readFile } from 'node:fs/promises';
import { separarChave } from './linhas';
import { presenceFileDaLinha, registroDeLinhas } from './paths';

/** Estados de presença que o coletor grava (espelha PresenceState do domínio). */
type PresenceState = 'available' | 'unavailable' | 'composing' | 'recording' | 'paused';

interface PresenceEntry {
  chatJid: string;
  participant: string;
  state: PresenceState;
  lastSeen: number | null;
  /** ms epoch de quando o coletor observou esse estado. */
  updatedAt: number;
}

interface PresenceSidecar {
  version: number;
  updatedAt: string;
  presences: Record<string, PresenceEntry>;
}

/**
 * "Digitando" e "online" são vivos por instantes. Se o último update tem mais que
 * isso, paramos de mostrá-los como ativos (o WhatsApp para de mandar presença
 * quando o app fecha). `lastSeen` segue válido como "visto por último".
 */
const TYPING_TTL_MS = 12_000; // composing/recording somem rápido
const ONLINE_TTL_MS = 40_000; // "available" sem update vira offline

/** Estado de presença resolvido para a UI (já com staleness aplicada). */
export interface PresenceView {
  /** 'typing' (digitando) · 'recording' (gravando áudio) · 'online' · 'offline'. */
  status: 'typing' | 'recording' | 'online' | 'offline';
  /** "Visto por último" em ms epoch, quando conhecido; senão null. */
  lastSeen: number | null;
  /** Número de quem está digitando/online (no grupo, o participante); null se o coletor não disse. */
  participante: string | null;
}

/**
 * Lê o sidecar de presença e resolve a presença ATUAL de uma conversa.
 * Aceita a chave completa (`<linha>--<slug>`) ou o slug legado da padrão:
 * lê o `.presence.json` da linha certa e busca pelo slug puro dentro dele
 * (a chave dentro do arquivo continua sendo o slug daquela linha).
 * Tolera ausência do arquivo (coletor antigo/offline) e aplica TTL para não
 * mostrar "digitando…" preso. Retorna null quando não há nada útil a mostrar.
 */
export function resolverPresenca(entry: PresenceEntry, agora = Date.now()): PresenceView | null {
  const age = agora - (entry.updatedAt ?? 0);
  const lastSeen = typeof entry.lastSeen === 'number' ? entry.lastSeen : null;
  const participante = (entry.participant ?? '').split('@')[0]?.split(':')[0] || null;

  if ((entry.state === 'composing' || entry.state === 'recording') && age < TYPING_TTL_MS) {
    return { status: entry.state === 'recording' ? 'recording' : 'typing', lastSeen, participante };
  }
  if (entry.state === 'available' && age < ONLINE_TTL_MS) {
    return { status: 'online', lastSeen, participante };
  }
  // Offline / paused / estados expirados: só vale a pena se soubermos o lastSeen.
  if (lastSeen) return { status: 'offline', lastSeen, participante };
  return null;
}

/** Lê um sidecar `.presence.json` pelos slugs puros e resolve a presença atual de cada um. */
export async function lerPresencasArquivo(arquivo: string): Promise<Record<string, PresenceView>> {
  const out: Record<string, PresenceView> = {};
  let data: PresenceSidecar;
  try {
    data = JSON.parse(await readFile(arquivo, 'utf8')) as PresenceSidecar;
  } catch {
    return out;
  }
  const agora = Date.now();
  for (const [slug, entry] of Object.entries(data?.presences ?? {})) {
    const view = resolverPresenca(entry, agora);
    if (view) out[slug] = view;
  }
  return out;
}

export async function readPresence(chaveOuSlug: string): Promise<PresenceView | null> {
  const { linha, slug } = separarChave(chaveOuSlug, registroDeLinhas());
  let entry: PresenceEntry | undefined;
  try {
    const raw = await readFile(presenceFileDaLinha(linha), 'utf8');
    const data = JSON.parse(raw) as PresenceSidecar;
    entry = data?.presences?.[slug];
  } catch {
    return null; // sem sidecar ou JSON inválido → sem presença
  }
  if (!entry) return null;
  return resolverPresenca(entry);
}
