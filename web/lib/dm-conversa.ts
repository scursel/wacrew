import { buildContacts, type Contacts } from './contacts';
import { listGroups } from './data';
import { chaveDe, separarChave } from './linhas';
import { registroDeLinhas } from './paths';
import { slugCanonicoDm, slugsIrmaosDeDm } from './dm-irmaos';

export interface IrmaosDm {
  irmaos: string[];
  canonico: string;
}

/**
 * Resolve irmãos de DM (telefone × LID) a partir de contatos e conversas já
 * conhecidas. Aceita a chave completa ou o slug legado: os irmãos são
 * sempre da MESMA linha da conversa (o mesmo `dm-<tel>` na outra linha é
 * outra conversa — multi-linha, fatia 2). Grupo devolve só a própria chave.
 */
export function resolverIrmaosDmDe(
  chaveOuSlug: string,
  contacts: Contacts,
  existentes: ReadonlySet<string>,
): IrmaosDm {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  const propria = chaveDe(linha, slug, registro);
  if (!/^dm-\d+$/.test(slug)) return { irmaos: [propria], canonico: propria };
  const purosExistentes = new Set<string>();
  for (const e of existentes) {
    const s = separarChave(e, registro);
    if (s.linha === linha) purosExistentes.add(s.slug);
  }
  const irmaosPuros = slugsIrmaosDeDm(slug, contacts, purosExistentes);
  const irmaos = irmaosPuros.map((s) => chaveDe(linha, s, registro));
  return { irmaos, canonico: chaveDe(linha, slugCanonicoDm(irmaosPuros, contacts) || slug, registro) };
}

/**
 * Painel do dono: lê contatos + grupos no disco e resolve irmãos/canônico
 * da conversa. Use na página `/g/[slug]` e em `/api/messages` / `/api/history`.
 */
export async function resolverIrmaosDm(chaveOuSlug: string): Promise<IrmaosDm> {
  const registro = registroDeLinhas();
  const { slug } = separarChave(chaveOuSlug, registro);
  if (!/^dm-\d+$/.test(slug)) {
    const { linha } = separarChave(chaveOuSlug, registro);
    const propria = chaveDe(linha, slug, registro);
    return { irmaos: [propria], canonico: propria };
  }
  const [contacts, groups] = await Promise.all([buildContacts(), listGroups()]);
  return resolverIrmaosDmDe(chaveOuSlug, contacts, new Set(groups.map((g) => g.chave ?? g.slug)));
}
