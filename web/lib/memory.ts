import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { separarChave } from "./linhas";
import { registroDeLinhas, safeDataPathLinha } from "./paths";

/**
 * Lê a memória curada do grupo (`data/<slug>/copilot/memory.md`). Texto livre
 * (não exige frontmatter). Ausente → string vazia.
 */
function arquivoMemory(chaveOuSlug: string): string {
  // F9: chave composta resolve na pasta DA LINHA (antes lia <raiz>/<chave>/, inexistente).
  const { linha, slug } = separarChave(chaveOuSlug, registroDeLinhas());
  return safeDataPathLinha(linha, slug, "copilot", "memory.md");
}

export async function readGroupMemory(slug: string): Promise<string> {
  try {
    return await readFile(arquivoMemory(slug), "utf8");
  } catch {
    return "";
  }
}

/** Grava a memória do grupo com escrita atômica (tmp + rename), criando o dir antes. */
export async function writeGroupMemory(slug: string, content: string): Promise<void> {
  const path = arquivoMemory(slug);
  await mkdir(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${process.pid}-${Date.now()}.tmp`);
  await writeFile(tmp, content, "utf8");
  await rename(tmp, path);
}
