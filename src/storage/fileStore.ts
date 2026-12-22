import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, appendFile, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type {
  CallRecord,
  DeleteRecord,
  EditRecord,
  MediaKind,
  MediaOverlayRecord,
  MessageRecord,
  PollRecord,
  PollVoteRecord,
  ReactionRecord,
  ReceiptRecord,
} from '../core/message.js';
import type { MessageStore } from '../core/ports.js';
import { logger } from '../logger.js';
import { serializarArquivo } from './atomic.js';
import { fundirConversa } from './fundir-conversa.js';

/**
 * receipts.jsonl cresce rápido em grupo grande: cada leitura de cada participante
 * grava uma linha com a lista inteira de quem já leu. Passou deste tamanho, o
 * arquivo é compactado para a última linha de cada mensagem (é o que o leitor usa).
 */
const RECEIPTS_COMPACTAR_BYTES = 64 * 1024 * 1024;
/** Quanto anexar antes de conferir o tamanho de novo. */
const RECEIPTS_CONFERIR_A_CADA = 8 * 1024 * 1024;

/**
 * Grava o stream em `destino` via arquivo `.part` na mesma pasta e só renomeia
 * quando o pipeline termina. Falha no meio: apaga o `.part` e relança o erro,
 * para que nunca fique um arquivo truncado no caminho final (o `hasMedia` daria
 * por feito numa re-entrega).
 */
async function gravarAtomico(destino: string, data: Readable): Promise<void> {
  const part = `${destino}.${randomUUID()}.part`;
  try {
    await pipeline(data, createWriteStream(part));
    await rename(part, destino);
  } catch (err) {
    await rm(part, { force: true });
    throw err;
  }
}

/** Reescreve o arquivo só com a última linha de cada targetId, na ordem da última aparição. */
export async function compactarReceipts(path: string): Promise<{ antes: number; depois: number }> {
  const ultima = new Map<string, string>();
  const entrada = createInterface({ input: createReadStream(path, 'utf8'), crlfDelay: Infinity });
  for await (const linha of entrada) {
    const t = linha.trim();
    if (!t) continue;
    try {
      const id = (JSON.parse(t) as { targetId?: string }).targetId;
      if (!id) continue;
      ultima.delete(id);
      ultima.set(id, t);
    } catch {
      // linha corrompida: descarta
    }
  }
  const antes = (await stat(path)).size;
  const tmp = `${path}.${randomUUID()}.tmp`;
  const saida = createWriteStream(tmp, 'utf8');
  for (const linha of ultima.values()) {
    if (!saida.write(`${linha}\n`)) await new Promise((r) => saida.once('drain', r));
  }
  await new Promise<void>((resolve, reject) =>
    saida.end((err?: Error | null) => (err ? reject(err) : resolve())),
  );
  await rename(tmp, path);
  return { antes, depois: (await stat(path)).size };
}

const MAX_CACHED_GROUPS = 256;

/** Persiste conteúdo em disco, organizado por grupo. */
export class FileStore implements MessageStore {
  private readonly receiptsAnexados = new Map<string, number>();
  private readonly seenByGroup = new Map<string, Promise<Set<string>>>();

  constructor(private readonly dataDir: string) {}

  private groupDir(slug: string): string {
    return join(this.dataDir, slug);
  }

  private getSeenIds(groupSlug: string): Promise<Set<string>> {
    const cached = this.seenByGroup.get(groupSlug);
    if (cached) {
      this.seenByGroup.delete(groupSlug);
      this.seenByGroup.set(groupSlug, cached);
      return cached;
    }
    const loading = (async () => {
      const seen = new Set<string>();
      try {
        const entrada = createInterface({
          input: createReadStream(join(this.groupDir(groupSlug), 'messages.jsonl'), 'utf8'),
          crlfDelay: Infinity,
        });
        for await (const line of entrada) {
          const t = line.trim();
          if (!t) continue;
          try {
            const parsed = JSON.parse(t) as { id?: unknown };
            if (typeof parsed.id === 'string' && parsed.id) seen.add(parsed.id);
          } catch {
            // linha corrompida — ignora
          }
        }
      } catch {
        // arquivo ainda não existe
      }
      return seen;
    })();
    this.seenByGroup.set(groupSlug, loading);
    if (this.seenByGroup.size > MAX_CACHED_GROUPS) {
      const oldest = this.seenByGroup.keys().next().value;
      if (oldest !== undefined) this.seenByGroup.delete(oldest);
    }
    return loading;
  }

  /** Executa a fusão sob o mesmo bloqueio usado pelas gravações. */
  async fundirDuplicatas(
    canonico: string,
    duplicado: string,
    maxRecentMs: number,
  ): Promise<boolean> {
    if (canonico === duplicado) return false;
    const slugs = [canonico, duplicado].sort();
    return serializarArquivo(this.groupDir(slugs[0]!), () =>
      serializarArquivo(this.groupDir(slugs[1]!), async () => {
        for (const slug of slugs) {
          const info = await stat(join(this.groupDir(slug), 'messages.jsonl')).catch(() => null);
          if (info && Date.now() - info.mtimeMs < maxRecentMs) return false;
        }
        const result = await fundirConversa(this.dataDir, canonico, duplicado);
        if (result.ok) {
          this.seenByGroup.delete(canonico);
          this.seenByGroup.delete(duplicado);
        }
        return result.ok;
      }),
    );
  }

  async hasMedia(groupSlug: string, kind: MediaKind, fileName: string): Promise<boolean> {
    try {
      await access(join(this.groupDir(groupSlug), kind, fileName));
      return true;
    } catch {
      return false;
    }
  }

  async saveMedia(
    groupSlug: string,
    kind: MediaKind,
    fileName: string,
    data: Readable,
  ): Promise<string> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = join(this.groupDir(groupSlug), kind);
      await mkdir(dir, { recursive: true });
      const fullPath = join(dir, fileName);
      await gravarAtomico(fullPath, data);
      // Caminho relativo a DATA_DIR (com separador '/' para ser portável no jsonl).
      return `${groupSlug}/${kind}/${fileName}`;
    });
  }

  async saveRecord(groupSlug: string, record: MessageRecord): Promise<boolean> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const seen = await this.getSeenIds(groupSlug);
      if (record.id && seen.has(record.id)) return false;
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'messages.jsonl'), `${JSON.stringify(record)}\n`, 'utf8');
      if (record.id) seen.add(record.id);
      await appendFile(join(dir, 'log.md'), this.renderMarkdown(record), 'utf8');
      return true;
    });
  }

  async saveReaction(groupSlug: string, reaction: ReactionRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'reactions.jsonl'), `${JSON.stringify(reaction)}\n`, 'utf8');
    });
  }

  async saveReceipt(groupSlug: string, receipt: ReceiptRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      const path = join(dir, 'receipts.jsonl');
      const linha = `${JSON.stringify(receipt)}\n`;
      await appendFile(path, linha, 'utf8');
      const anexados =
        (this.receiptsAnexados.get(groupSlug) ?? RECEIPTS_CONFERIR_A_CADA) +
        Buffer.byteLength(linha);
      if (anexados < RECEIPTS_CONFERIR_A_CADA) {
        this.receiptsAnexados.set(groupSlug, anexados);
        return;
      }
      this.receiptsAnexados.set(groupSlug, 0);
      if ((await stat(path)).size < RECEIPTS_COMPACTAR_BYTES) return;
      try {
        const resultado = await compactarReceipts(path);
        logger.info({ group: groupSlug, ...resultado }, 'receipts.jsonl compactado');
      } catch (err) {
        logger.warn({ err, group: groupSlug }, 'Falha ao compactar receipts.jsonl.');
      }
    });
  }

  async savePoll(groupSlug: string, poll: PollRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'polls.jsonl'), `${JSON.stringify(poll)}\n`, 'utf8');
    });
  }

  async savePollVote(groupSlug: string, vote: PollVoteRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'poll-votes.jsonl'), `${JSON.stringify(vote)}\n`, 'utf8');
    });
  }

  async saveCall(groupSlug: string, call: CallRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'calls.jsonl'), `${JSON.stringify(call)}\n`, 'utf8');
    });
  }

  async saveEdit(groupSlug: string, edit: EditRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'edits.jsonl'), `${JSON.stringify(edit)}\n`, 'utf8');
    });
  }

  async saveDelete(groupSlug: string, del: DeleteRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'deletes.jsonl'), `${JSON.stringify(del)}\n`, 'utf8');
    });
  }

  async saveMediaPath(groupSlug: string, overlay: MediaOverlayRecord): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await appendFile(join(dir, 'media.jsonl'), `${JSON.stringify(overlay)}\n`, 'utf8');
    });
  }

  /** Foto do grupo: cache sobrescrito a cada refresh em <slug>/avatar.jpg. */
  async saveAvatar(groupSlug: string, data: Readable): Promise<void> {
    return serializarArquivo(this.groupDir(groupSlug), async () => {
      const dir = this.groupDir(groupSlug);
      await mkdir(dir, { recursive: true });
      await gravarAtomico(join(dir, 'avatar.jpg'), data);
    });
  }

  /** Bloco legível por humano/IA para o log.md cronológico. */
  private renderMarkdown(r: MessageRecord): string {
    const head = `- **${r.timestamp}** · _${r.senderName}_ · \`${r.type}\``;
    const quoted = r.quotedText ? `\n  > ${r.quotedText.replace(/\n/g, '\n  > ')}` : '';
    const body = r.text ? `\n  ${r.text.replace(/\n/g, '\n  ')}` : '';
    const media = r.mediaPath ? `\n  📎 \`${r.mediaPath}\`` : '';
    return `${head}${quoted}${body}${media}\n`;
  }
}
