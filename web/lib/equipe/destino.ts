import { readGroupsConfig } from '../config';
import { type Contacts, sendableDmJid } from '../contacts';
import { readGroupRecords } from '../data';
import { chaveDe, separarChave, type RegistroLinhas } from '../linhas';
import { registroDeLinhas } from '../paths';
import { canonicalSlug, type GroupRef } from '../resolve-grupo';
import { contatosDeIdentidade, contatosDeIdentidadeDaLinha } from './identidade';

interface Deps {
  contatos(): Promise<Contacts>;
  grupos(): Promise<GroupRef[]>;
  /** Registros gravados no diretório do chat. */
  registros(slug: string): Promise<Array<{ groupJid: string; timestamp: string }>>;
  /** Contatos da linha da conversa (multi-linha); ausente = `contatos()`. */
  contatosDaLinha?(linha: string): Promise<Contacts>;
  /** groups.config da linha; ausente = `grupos()`. */
  gruposDaLinha?(linha: string): Promise<GroupRef[]>;
  /** Registro de linhas para separar a chave; ausente = o do painel. */
  registro?: RegistroLinhas;
}

const PADRAO: Deps = {
  contatos: contatosDeIdentidade,
  grupos: readGroupsConfig,
  registros: readGroupRecords,
  contatosDaLinha: contatosDeIdentidadeDaLinha,
  gruposDaLinha: (linha) => readGroupsConfig(linha),
};

/**
 * Jid de envio a partir da CHAVE da conversa (multi-linha, fatia 2). O
 * atendente nunca informa número nem jid. DM: mesma regra do MCP (LID vira
 * o telefone conhecido no sidecar DA LINHA). Grupo: o jid de grupo do
 * registro mais novo gravado no próprio diretório (a identidade do chat,
 * como no composer do dono); o slug derivado do nome pode coincidir com
 * outro grupo. Só sem registros vale o groups.config DA LINHA, pelo slug
 * persistido ou derivado; se mais de um grupo tiver esse slug, nada sai.
 */
export async function destinoDaChave(chaveOuSlug: string, deps: Deps = PADRAO): Promise<string | null> {
  const registro = deps.registro ?? registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  const dm = /^dm-(\d+)$/.exec(slug);
  if (dm?.[1]) {
    const contatos = deps.contatosDaLinha ? await deps.contatosDaLinha(linha) : await deps.contatos();
    return sendableDmJid(contatos, dm[1]);
  }
  let novo: { groupJid: string; timestamp: string } | null = null;
  for (const r of await deps.registros(chaveDe(linha, slug, registro))) {
    if (r.groupJid?.endsWith('@g.us') && (!novo || r.timestamp > novo.timestamp)) novo = r;
  }
  if (novo) return novo.groupJid;
  const grupos = deps.gruposDaLinha ? await deps.gruposDaLinha(linha) : await deps.grupos();
  const ids = grupos.filter((g) => canonicalSlug(g) === slug).map((g) => g.id);
  return ids.length === 1 ? (ids[0] ?? null) : null;
}

/** Atalho legado: slug puro é a conversa da linha padrão (comportamento atual). */
export async function destinoDoSlug(slug: string, deps: Deps = PADRAO): Promise<string | null> {
  return destinoDaChave(slug, deps);
}

/**
 * O jid confere com a conversa da chave? (fatia 3: envio do dono validado
 * no servidor — trocar de linha numa conversa existente é impossível por
 * construção.) Compara o user-part, aceitando a equivalência LID↔telefone
 * do sidecar da linha (o composer pode mandar o jid pelo LID e o destino
 * resolvido é o telefone, e vice-versa). Sem destino conhecido, confere
 * (comportamento legado: quem trava é o coletor, não o painel).
 */
export async function jidConfereComChave(chaveOuSlug: string, jid: string, deps: Deps = PADRAO): Promise<boolean> {
  const registro = deps.registro ?? registroDeLinhas();
  const { linha } = separarChave(chaveOuSlug, registro);
  const destino = await destinoDaChave(chaveOuSlug, deps).catch(() => null);
  if (!destino) return true;
  const parte = (j: string) => j.split('@')[0]?.split(':')[0] ?? '';
  const bp = parte(jid);
  const dp = parte(destino);
  if (dp === bp) return true;
  const contatos = deps.contatosDaLinha ? await deps.contatosDaLinha(linha).catch(() => null) : null;
  const bpFone = contatos?.phones.get(bp) ?? bp;
  return dp === bpFone;
}
