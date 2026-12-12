import { randomUUID } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { linhaPadrao, linhaPorId, separarChave } from './linhas';
import { DATA_DIR, registroDeLinhas, safeDataPathLinha } from './paths';

export interface NotaInterna {
  id: string;
  autor: string;
  autorNome: string;
  texto: string;
  mencoes: string[];
  timestamp: string;
}

export function extrairMencoesInternas(texto: string): string[] {
  const encontrados = new Set<string>();
  const re = /(?:^|\s)@([a-z0-9._-]{2,32})/gi;
  for (const m of texto.matchAll(re)) {
    if (m[1]) encontrados.add(m[1].toLowerCase());
  }
  return [...encontrados];
}

/**
 * F8: a nota mora na pasta DA LINHA da conversa. Chave composta
 * (`oficina--dm-X`) resolve para `linhas/oficina/dm-X/notas-internas.jsonl`;
 * nunca `<DATA_DIR>/oficina--dm-X/` na raiz (pasta fantasma que a varredura
 * da padrão lia como slug dela). `dataDir` explícito (testes) é a raiz do
 * painel equivalente — o prefixo da linha entra por baixo dele.
 */
function arquivoNotas(chaveOuSlug: string, dataDir?: string): string {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  if (!dataDir || dataDir === DATA_DIR) {
    return safeDataPathLinha(linha, slug, 'notas-internas.jsonl');
  }
  const linhaObj = linhaPorId(linha, registro) ?? linhaPadrao(registro);
  const rel = linhaObj.dataDir === '.' ? '' : linhaObj.dataDir;
  return join(dataDir, ...(rel ? rel.split('/') : []), slug, 'notas-internas.jsonl');
}

export async function lerNotasInternas(slug: string, dataDir?: string): Promise<NotaInterna[]> {
  try {
    const raw = await readFile(arquivoNotas(slug, dataDir), 'utf8');
    const out: NotaInterna[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const n = JSON.parse(line) as NotaInterna;
        if (n && typeof n.id === 'string' && typeof n.texto === 'string') out.push(n);
      } catch {
        /* linha corrompida */
      }
    }
    return out.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  } catch {
    return [];
  }
}

export async function adicionarNotaInterna(
  slug: string,
  input: { autor: string; autorNome: string; texto: string },
  dataDir: string = DATA_DIR,
): Promise<NotaInterna> {
  const texto = input.texto.trim();
  if (!texto) throw new Error('texto obrigatório');
  const file = arquivoNotas(slug, dataDir);
  await mkdir(dirname(file), { recursive: true });
  const nota: NotaInterna = {
    id: `nota-${randomUUID()}`,
    autor: input.autor,
    autorNome: input.autorNome,
    texto,
    mencoes: extrairMencoesInternas(texto),
    timestamp: new Date().toISOString(),
  };
  await appendFile(file, `${JSON.stringify(nota)}\n`, 'utf8');
  return nota;
}
