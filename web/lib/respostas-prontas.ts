import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';
import { interpolarResposta, type RespostaPronta } from './respostas-prontas-interp';

export { interpolarResposta, type RespostaPronta };

const ARQUIVO = join(DATA_DIR, '.respostas-prontas.json');

function normalizarAtalho(raw: string): string {
  return raw.trim().replace(/^\/+/, '').toLowerCase();
}

export async function readRespostasProntas(file = ARQUIVO): Promise<RespostaPronta[]> {
  try {
    const parsed = JSON.parse(await readFile(file, 'utf8')) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (x): x is RespostaPronta =>
          Boolean(x) &&
          typeof x === 'object' &&
          typeof (x as RespostaPronta).id === 'string' &&
          typeof (x as RespostaPronta).atalho === 'string' &&
          typeof (x as RespostaPronta).titulo === 'string' &&
          typeof (x as RespostaPronta).texto === 'string',
      )
      .sort((a, b) => a.atalho.localeCompare(b.atalho));
  } catch {
    return [];
  }
}

export async function upsertRespostaPronta(
  input: { id?: string; atalho: string; titulo: string; texto: string; departamentoId?: string | null; packOrigem?: 'autocenter' },
  file = ARQUIVO,
): Promise<RespostaPronta[]> {
  const atalho = normalizarAtalho(input.atalho);
  const titulo = input.titulo.trim();
  const texto = input.texto.trim();
  if (!atalho || !titulo || !texto) {
    throw new Error('atalho, título e texto são obrigatórios');
  }
  return alterarJsonAtomico<RespostaPronta[]>(file, [], (lista) => {
    if (!Array.isArray(lista)) throw new Error('respostas prontas inválidas');
    const id = input.id?.trim() || randomUUID();
    const conflito = lista.find((r) => r.atalho === atalho && r.id !== id);
    if (conflito) {
      throw new Error(`já existe resposta com o atalho /${atalho}`);
    }
    const idx = lista.findIndex((r) => r.id === id);
    const existente = idx >= 0 ? lista[idx] : undefined;
    const departamentoId =
      input.departamentoId === undefined
        ? (existente?.departamentoId ?? undefined)
        : input.departamentoId?.trim()
          ? input.departamentoId.trim()
          : null;
    const item: RespostaPronta = {
      id,
      atalho,
      titulo,
      texto,
      ...(departamentoId !== undefined ? { departamentoId } : {}),
      ...(input.packOrigem ?? existente?.packOrigem ? { packOrigem: (input.packOrigem ?? existente?.packOrigem) as 'autocenter' } : {}),
    };
    if (idx >= 0) lista[idx] = item;
    else lista.push(item);
    lista.sort((a, b) => a.atalho.localeCompare(b.atalho));
  });
}

/** Acrescenta itens novos pulando atalho já existente (semeadura nunca sobrescreve). */
export async function adicionarRespostas(
  novas: RespostaPronta[],
  file = ARQUIVO,
): Promise<RespostaPronta[]> {
  return alterarJsonAtomico<RespostaPronta[]>(file, [], (lista) => {
    if (!Array.isArray(lista)) throw new Error('respostas prontas inválidas');
    const atalhos = new Set(lista.map((r) => r.atalho));
    for (const item of novas) {
      if (atalhos.has(item.atalho)) continue;
      lista.push(item);
      atalhos.add(item.atalho);
    }
    lista.sort((a, b) => a.atalho.localeCompare(b.atalho));
  });
}

/** Visibilidade da equipe: sem departamento, todos veem; com, só quem é do departamento. */
export function visivelParaDepartamentos(item: RespostaPronta, departamentosDoAtendente: readonly string[]): boolean {
  return !item.departamentoId || departamentosDoAtendente.includes(item.departamentoId);
}

export function filtrarVisiveis(lista: RespostaPronta[], departamentosDoAtendente: readonly string[]): RespostaPronta[] {
  return lista.filter((item) => visivelParaDepartamentos(item, departamentosDoAtendente));
}

export async function deleteRespostaPronta(id: string, file = ARQUIVO): Promise<RespostaPronta[]> {
  return alterarJsonAtomico<RespostaPronta[]>(file, [], (lista) => {
    if (!Array.isArray(lista)) throw new Error('respostas prontas inválidas');
    return lista.filter((r) => r.id !== id);
  });
}
