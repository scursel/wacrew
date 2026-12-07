import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { safeDataPath } from "./paths";

/**
 * Lê a memória curada do grupo (`data/<slug>/copilot/memory.md`). Texto livre
 * (não exige frontmatter). Ausente → string vazia.
 */
export async function readGroupMemory(slug: string): Promise<string> {
  try {
    return await readFile(safeDataPath(slug, "copilot", "memory.md"), "utf8");
  } catch {
    return "";
  }
}

/** Grava a memória do grupo com escrita atômica (tmp + rename), criando o dir antes. */
export async function writeGroupMemory(slug: string, content: string): Promise<void> {
  const path = safeDataPath(slug, "copilot", "memory.md");
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}-${Date.now()}.tmp`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, path);
}
