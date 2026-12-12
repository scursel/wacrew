import { readFile } from 'node:fs/promises';
import { alterarJsonAtomico, writeJsonAtomic } from './json-store';
import { GROUPS_CONFIG, SETTINGS_FILE, STATUS_FILE, TAGS_FILE, TEAM_FILE, groupsConfigDaLinha, statusFileDaLinha } from './paths';

// ---------- Grupos ----------

export interface GroupEntry {
  id: string;
  name: string;
  watch: boolean;
  /** Slug estável persistido pelo coletor — preservar em toda reescrita. */
  slug?: string;
}

export interface GroupWithTags extends GroupEntry {
  tags: string[];
}

/**
 * groups.config de uma linha (sem id = linha padrão, comportamento atual).
 * Linha desconhecida/ilegível lê o arquivo da padrão via o resolver de paths.
 */
export async function readGroupsConfig(linha?: string): Promise<GroupEntry[]> {
  try {
    const raw = await readFile(linha ? groupsConfigDaLinha(linha) : GROUPS_CONFIG, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((e): e is GroupEntry => !!e && typeof e === 'object' && 'id' in e)
      .map((e) => ({
        id: String(e.id),
        name: String(e.name ?? e.id),
        watch: e.watch === true,
        ...(typeof e.slug === 'string' && e.slug ? { slug: e.slug } : {}),
      }));
  } catch {
    return [];
  }
}

async function readTags(): Promise<Record<string, string[]>> {
  try {
    const parsed = JSON.parse(await readFile(TAGS_FILE, 'utf8')) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [id, tags] of Object.entries(parsed)) {
      if (Array.isArray(tags)) out[id] = tags.map(String);
    }
    return out;
  } catch {
    return {};
  }
}

/** Grupos com tags anexadas (ordenados por nome); com `linha`, do groups.config daquela linha. */
export async function readGroupsWithTags(linha?: string): Promise<GroupWithTags[]> {
  const [groups, tags] = await Promise.all([readGroupsConfig(linha), readTags()]);
  return groups
    .map((g) => ({ ...g, tags: tags[g.id] ?? [] }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Liga/desliga o monitoramento de um grupo e persiste (escrita atômica). */
export async function setGroupWatch(id: string, watch: boolean, linha?: string): Promise<GroupWithTags[]> {
  return setManyWatch([id], watch, linha);
}

/** Liga/desliga o monitoramento de vários grupos de uma vez (arquivo da linha quando informada). */
export async function setManyWatch(ids: string[], watch: boolean, linha?: string): Promise<GroupWithTags[]> {
  const set = new Set(ids);
  await alterarJsonAtomico<GroupEntry[]>(linha ? groupsConfigDaLinha(linha) : GROUPS_CONFIG, [], (groups) => {
    if (!Array.isArray(groups)) throw new Error('groups.config inválido');
    for (const g of groups) {
      if (set.has(g.id)) g.watch = watch;
    }
    groups.sort((a, b) => a.name.localeCompare(b.name));
  });
  return readGroupsWithTags(linha);
}

/** Define as tags de um grupo (arquivo separado, o coletor não toca). */
export async function setGroupTags(id: string, tagList: string[], linha?: string): Promise<GroupWithTags[]> {
  const clean = [...new Set(tagList.map((t) => t.trim().toLowerCase()).filter(Boolean))];
  await alterarJsonAtomico<Record<string, string[]>>(TAGS_FILE, {}, (tags) => {
    if (!tags || typeof tags !== 'object' || Array.isArray(tags)) throw new Error('tags inválidas');
    if (clean.length) tags[id] = clean;
    else delete tags[id];
  });
  return readGroupsWithTags(linha);
}

// ---------- Status do coletor ----------

export interface CollectorStatus {
  connection: 'open' | 'connecting' | 'qr' | 'close' | 'logged_out' | 'unknown' | 'offline';
  qr: string | null;
  pairingCode: string | null;
  watchedCount: number;
  updatedAt: string | null;
  connectedAt?: string | null;
  pendingSyncDone?: boolean;
  lastInboundAt?: string | null;
  recentDisconnects?: number;
  lastError?: string | null;
}

const OFFLINE: CollectorStatus = {
  connection: 'offline',
  qr: null,
  pairingCode: null,
  watchedCount: 0,
  updatedAt: null,
};

/** Status do coletor de uma linha (sem id = padrão, como hoje). */
export async function readStatus(linha?: string): Promise<CollectorStatus> {
  try {
    const raw = await readFile(linha ? statusFileDaLinha(linha) : STATUS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<CollectorStatus>;
    return {
      connection: parsed.connection ?? 'unknown',
      qr: parsed.qr ?? null,
      pairingCode: parsed.pairingCode ?? null,
      watchedCount: parsed.watchedCount ?? 0,
      updatedAt: parsed.updatedAt ?? null,
    };
  } catch {
    return OFFLINE;
  }
}

// ---------- Preferências de transcrição ----------

export interface PanelSettings {
  model: string;
  language: string;
}

export const DEFAULT_SETTINGS: PanelSettings = {
  model: process.env.WAC_WHISPER_MODEL ?? 'mlx-community/whisper-large-v3-mlx',
  language: process.env.WAC_WHISPER_LANG ?? 'pt',
};

export async function readSettings(): Promise<PanelSettings> {
  try {
    const raw = await readFile(SETTINGS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PanelSettings>;
    return {
      model: parsed.model || DEFAULT_SETTINGS.model,
      language: parsed.language || DEFAULT_SETTINGS.language,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function writeSettings(patch: Partial<PanelSettings>): Promise<PanelSettings> {
  return alterarJsonAtomico<PanelSettings>(SETTINGS_FILE, DEFAULT_SETTINGS, (current) => ({
    model: patch.model || current.model || DEFAULT_SETTINGS.model,
    language: patch.language || current.language || DEFAULT_SETTINGS.language,
  }));
}

// ---------- Time (nós vs cliente) ----------

/** Ids marcados como "meu time" (data/.team.json). */
export async function readTeam(): Promise<string[]> {
  try {
    const parsed = JSON.parse(await readFile(TEAM_FILE, 'utf8')) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export async function setTeam(ids: string[]): Promise<string[]> {
  const clean = [...new Set(ids.map((i) => i.trim()).filter(Boolean))];
  await alterarJsonAtomico<string[]>(TEAM_FILE, [], () => clean);
  return clean;
}
