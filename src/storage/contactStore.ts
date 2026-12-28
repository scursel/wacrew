import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { serializarArquivo, writeJsonAtomicNode } from './atomic.js';

/**
 * Mapa de contatos LID↔telefone↔nome, persistido como sidecar JSON em
 * `<DATA_DIR>/.contacts.json`. Resolve o problema de contatos derivados de
 * grupo cujo `id` é um LID (`<num>@lid`, ID de privacidade) e não o telefone.
 *
 * O mapa é indexado pela "user-part" do JID (o pedaço antes do `@`, sem o
 * sufixo de device `:NN`), porque é assim que o painel chaveia contatos
 * (ver `web/lib/contacts.ts#numberFromJid`). Tanto a user-part do LID quanto a
 * do telefone apontam para a MESMA entrada enriquecida, então o painel resolve
 * nome+telefone a partir de qualquer um dos dois.
 */

/** Uma entrada de contato resolvida. Campos opcionais = ainda não conhecidos. */
export interface ContactEntry {
  /** user-part do telefone real (só dígitos), quando conhecido. */
  phone?: string;
  /** user-part do LID (`<num>` de `<num>@lid`), quando conhecido. */
  lid?: string;
  /** Melhor nome conhecido (name salvo > notify/pushName). */
  name?: string;
  /** Mantém a prioridade da agenda ao juntar telefone e LID depois de reiniciar. */
  nameSaved?: boolean;
}

/** Formato do arquivo `.contacts.json`. */
export interface ContactSidecar {
  version: 1;
  updatedAt: string;
  /** user-part (LID ou telefone) -> entrada. Chaves duplicadas apontam p/ a mesma info. */
  contacts: Record<string, ContactEntry>;
}

const SIDECAR_NAME = '.contacts.json';

/** user-part de um jid: `250...@lid` -> `250...`, `55..:12@s..` -> `55..`. */
function userPart(jid: string): string {
  return (jid.split('@')[0] ?? '').split(':')[0] ?? '';
}

/** True se o jid é um LID (`@lid`). */
function isLid(jid: string): boolean {
  return jid.endsWith('@lid');
}

/** True se o jid é um telefone real (`@s.whatsapp.net`). */
function isPhone(jid: string): boolean {
  return jid.endsWith('@s.whatsapp.net');
}

/**
 * Acumula em memória o mapa de contatos e persiste atomicamente em disco.
 * Tolerante a falhas: nada aqui pode derrubar o coletor — erros são engolidos
 * pelo chamador (fire-and-forget). O sidecar é 100% opcional para o painel.
 */
export class ContactStore {
  private readonly path: string;
  /** Chave canônica de uma pessoa (preferimos o telefone; senão o LID). */
  private readonly people = new Map<string, ContactEntry>();
  /** Alias user-part (lid OU phone) -> chave canônica. */
  private readonly aliasToKey = new Map<string, string>();
  private dirty = false;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(dataDir: string) {
    this.path = join(dataDir, SIDECAR_NAME);
  }

  /** Carrega o sidecar existente (se houver) para não perder o que já se sabia. */
  async load(): Promise<void> {
    try {
      const raw = await readFile(this.path, 'utf8');
      const data = JSON.parse(raw) as ContactSidecar;
      if (data?.contacts) {
        for (const entry of Object.values(data.contacts)) this.merge(entry);
      }
    } catch {
      // Sem sidecar ainda (coletor novo) — começa vazio.
    }
  }

  /**
   * Mescla uma observação de contato. Aceita qualquer combinação de
   * lid/phone/name; vincula os aliases e funde com o que já se sabe.
   */
  merge(obs: ContactEntry): void {
    const lid = obs.lid?.trim() || undefined;
    const phone = obs.phone?.trim() || undefined;
    if (!lid && !phone) return;

    const phoneKey = phone ? this.aliasToKey.get(phone) : undefined;
    const lidKey = lid ? this.aliasToKey.get(lid) : undefined;
    const key = phoneKey ?? lidKey ?? phone ?? (lid as string);
    const entry: ContactEntry = this.people.get(key) ?? {};
    if (lidKey && lidKey !== key) {
      const old = this.people.get(lidKey);
      if (old) {
        mergeName(entry, old);
        entry.phone ??= old.phone;
        entry.lid ??= old.lid;
        this.people.delete(lidKey);
        for (const [alias, value] of this.aliasToKey)
          if (value === lidKey) this.aliasToKey.set(alias, key);
      }
    }
    if (phone) entry.phone = phone;
    if (lid) entry.lid = lid;
    mergeName(entry, obs);
    this.people.set(key, entry);
    if (entry.phone) this.aliasToKey.set(entry.phone, key);
    if (entry.lid) this.aliasToKey.set(entry.lid, key);
    this.scheduleFlush();
  }

  /**
   * Aceita um Contact do Baileys (que pode trazer id, lid, phoneNumber, name,
   * notify, verifiedName) e o normaliza para uma observação.
   */
  mergeContact(c: {
    id?: string;
    lid?: string;
    phoneNumber?: string;
    name?: string;
    notify?: string;
    verifiedName?: string;
  }): void {
    let lid = c.lid && isLid(c.lid) ? userPart(c.lid) : undefined;
    let phone = c.phoneNumber && isPhone(c.phoneNumber) ? userPart(c.phoneNumber) : undefined;
    // O `id` pode ser LID ou telefone — classifica pelo sufixo.
    if (c.id) {
      if (isLid(c.id) && !lid) lid = userPart(c.id);
      else if (isPhone(c.id) && !phone) phone = userPart(c.id);
    }
    const saved = c.name?.trim();
    const nameSaved = !!saved && isMeaningfulName(saved);
    const name = nameSaved ? saved : c.verifiedName?.trim() || c.notify?.trim();
    this.merge({ lid, phone, name, nameSaved });
  }

  /** Vincula explicitamente um LID a um telefone (vindo do lid-mapping). */
  mergeLidPn(lidJidOrNum: string, pnJidOrNum: string): void {
    const lid = userPart(lidJidOrNum);
    const phone = userPart(pnJidOrNum);
    if (!lid || !phone) return;
    this.merge({ lid, phone });
  }

  /** user-parts de LID dos contatos cujo telefone ainda não foi resolvido. */
  /** Telefone real conhecido de um user-part (LID ou telefone), ou null. */
  phoneOf(userPart: string): string | null {
    const key = this.aliasToKey.get(userPart);
    const entry = key ? this.people.get(key) : undefined;
    return entry?.phone ?? null;
  }

  lidsWithoutPhone(): string[] {
    const out: string[] = [];
    for (const entry of this.people.values()) {
      if (entry.lid && !entry.phone) out.push(entry.lid);
    }
    return out;
  }

  /** Snapshot serializável (com chaves duplicadas por alias p/ o painel). */
  snapshot(): ContactSidecar {
    const contacts: Record<string, ContactEntry> = {};
    for (const entry of this.people.values()) {
      const out: ContactEntry = {};
      if (entry.phone) out.phone = entry.phone;
      if (entry.lid) out.lid = entry.lid;
      if (entry.name) out.name = entry.name;
      if (entry.nameSaved) out.nameSaved = true;
      // Indexa por telefone E por LID (ambas user-parts resolvem a mesma info).
      if (entry.phone) contacts[entry.phone] = out;
      if (entry.lid) contacts[entry.lid] = out;
    }
    return { version: 1, updatedAt: new Date().toISOString(), contacts };
  }

  private scheduleFlush(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    // Debounce: agrupa rajadas de updates (ex.: contacts.upsert em massa).
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, 500);
  }

  /** Grava o sidecar atomicamente (tmp + rename) se houver mudanças. */
  async flush(): Promise<void> {
    if (!this.dirty) {
      await serializarArquivo(this.path, async () => {});
      return;
    }
    this.dirty = false;
    try {
      const snapshot = this.snapshot();
      await serializarArquivo(this.path, () => writeJsonAtomicNode(this.path, snapshot));
    } catch {
      // Falha de escrita não pode derrubar o coletor; tenta de novo no próximo flush.
      this.dirty = true;
    }
  }
}

function mergeName(entry: ContactEntry, incoming: ContactEntry): void {
  const name = incoming.name?.trim();
  if (!name) return;
  if (
    entry.name &&
    (!isMeaningfulName(name) || (!incoming.nameSaved && isMeaningfulName(entry.name)))
  )
    return;
  entry.name = name;
  if (incoming.nameSaved) entry.nameSaved = true;
}

function isMeaningfulName(name: string): boolean {
  return (
    !/^\d+(?::\d+)?(?:@(?:lid|s\.whatsapp\.net))?$/.test(name) &&
    !(/^[+\d\s().-]+$/.test(name) && name.replace(/\D/g, '').length >= 6) &&
    name !== 'Você' &&
    name !== 'desconhecido'
  );
}
