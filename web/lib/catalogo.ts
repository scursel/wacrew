import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { alterarJsonAtomico } from './json-store';
import { DATA_DIR } from './paths';
import {
  planejarImportacaoCsv,
  validarEntradaItemCatalogo,
  type EntradaItemCatalogo,
  type ItemCatalogo,
} from './catalogo-busca';

export type { EntradaItemCatalogo, ItemCatalogo } from './catalogo-busca';
export {
  analisarMedida,
  buscarCatalogo,
  extrairMedida,
  itensRelevantesPara,
  blocoCatalogoParaPrompt,
  REGRA_PRECOS_IA,
  resumoPrecoItem,
  textoPrecoItem,
} from './catalogo-busca';

interface ArquivoCatalogo {
  itens: ItemCatalogo[];
}

const arquivo = (dataDir = DATA_DIR) => join(dataDir, '.catalogo.json');

export async function lerCatalogo(dataDir = DATA_DIR): Promise<ItemCatalogo[]> {
  try {
    const j = JSON.parse(await readFile(arquivo(dataDir), 'utf8')) as Partial<ArquivoCatalogo>;
    return Array.isArray(j.itens) ? j.itens.filter((i) => i && typeof i.id === 'string' && typeof i.servico === 'string') : [];
  } catch {
    return [];
  }
}

let fila: Promise<unknown> = Promise.resolve();
function serializar<T>(fn: () => Promise<T>): Promise<T> {
  const passo = fila.then(fn);
  fila = passo.catch(() => {});
  return passo;
}

function gravar(itens: ItemCatalogo[], dataDir: string): Promise<void> {
  return alterarJsonAtomico<ArquivoCatalogo>(arquivo(dataDir), { itens: [] }, () => ({ itens })).then(() => {});
}

/** Cria (sem `id`) ou atualiza (com `id` existente). Lança Error legível quando a entrada é inválida. */
export async function salvarItemCatalogo(
  entrada: EntradaItemCatalogo & { id?: string },
  dataDir = DATA_DIR,
): Promise<ItemCatalogo> {
  const validado = validarEntradaItemCatalogo(entrada);
  if ('erro' in validado) throw new Error(validado.erro);
  return serializar(async () => {
    const itens = await lerCatalogo(dataDir);
    const agora = new Date().toISOString();
    const existente = entrada.id ? itens.find((i) => i.id === entrada.id) : undefined;
    const item: ItemCatalogo = {
      ...validado.item,
      id: existente?.id ?? randomUUID(),
      atualizadoEm: agora,
    };
    const finais = existente ? itens.map((i) => (i.id === item.id ? item : i)) : [...itens, item];
    await gravar(finais, dataDir);
    return item;
  });
}

export async function removerItemCatalogo(id: string, dataDir = DATA_DIR): Promise<boolean> {
  return serializar(async () => {
    const itens = await lerCatalogo(dataDir);
    const finais = itens.filter((i) => i.id !== id);
    if (finais.length === itens.length) return false;
    await gravar(finais, dataDir);
    return true;
  });
}

/** Importa CSV sobre a lista atual (casa por serviço+medida+marca) e persiste o resultado. */
export async function importarCsvCatalogo(
  csv: string,
  dataDir = DATA_DIR,
): Promise<{ criados: number; atualizados: number; erros: string[]; itens: ItemCatalogo[] }> {
  return serializar(async () => {
    const atuais = await lerCatalogo(dataDir);
    const plano = planejarImportacaoCsv(csv, atuais, new Date().toISOString());
    if (plano.criados || plano.atualizados) await gravar(plano.itens, dataDir);
    return { criados: plano.criados, atualizados: plano.atualizados, erros: plano.erros, itens: plano.itens };
  });
}
