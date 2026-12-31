import { stat } from 'node:fs/promises';
import { slugValido } from './api-v1';
import { readGroupsConfig } from './config';
import { lerAtribuicoes } from './equipe/atribuicoes';
import { separarChave } from './linhas';
import { registroDeLinhas, safeDataPathLinha } from './paths';
import { canonicalSlug } from './resolve-grupo';

export function chaveDeConversaValida(chave: string): boolean {
  // Prefixo desconhecido não pode virar um slug parecido na linha principal.
  return slugValido(chave) && !separarChave(chave, registroDeLinhas()).slug.includes('--');
}

/** Só depois de verificar o acesso, o resumo e o histórico fundido. */
export async function conversaVazia(
  chave: string,
): Promise<{ nome?: string; jid?: string; aguardando?: boolean } | null> {
  const { linha, slug } = separarChave(chave, registroDeLinhas());
  if (/^dm-\d+$/.test(slug)) {
    // O painel atribui o primeiro envio antes de o coletor gravar o histórico.
    if ((await lerAtribuicoes())[chave]?.responsavel) return { aguardando: true };
  } else {
    const grupos = (await readGroupsConfig(linha)).filter((g) => canonicalSlug(g) === slug);
    const grupo = grupos[0];
    if (grupo && grupos.length === 1) return { nome: grupo.name, jid: grupo.id };
    if (grupos.length > 1) return { aguardando: true };
  }
  // Uma conversa recém-criada pode ter só a pasta, antes do primeiro registro.
  try {
    return (await stat(safeDataPathLinha(linha, slug))).isDirectory() ? { aguardando: true } : null;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : { aguardando: true };
  }
}
