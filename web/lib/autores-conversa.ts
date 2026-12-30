import { buscarMensagens } from './busca-mensagens';
import type { DadosAtribuicaoConversa } from './caixa-dados';
import { buildContacts, type Contacts, numberFromJid, roleOf } from './contacts';
import { type MessageRecord, type MessageView, readGroupRecords } from './data';
import { DONO } from './equipe/atribuicoes';
import { janelaDaConversa } from './equipe/conversa';
import { acharUsuario, lerUsuarios } from './equipe/usuarios';
import { readTriage } from './triage';
import { type UltimoAtendimento, ultimoAtendimento } from './ultimo-atendimento';

type Carimbo = Pick<MessageRecord, 'fromMe' | 'ator' | 'usuario' | 'origem'>;
export type MensagemComCitacao = MessageView & { autorCitado?: Carimbo };
export type AtendimentoComAutor = UltimoAtendimento & { autor?: Carimbo };

type Equipe = Pick<DadosAtribuicaoConversa, 'eu' | 'equipe'>;
/** versao: versão imutável da conta (null no dono) — entra nas chaves do navegador. Opcional para não quebrar leitores montados à mão. */
export type LeitorConversa = Equipe & { donoLogin: string | null; versao?: number | null };

function carimbo({ ator, usuario, origem }: MessageRecord): Carimbo {
  return { fromMe: true, ator, usuario, origem };
}

/** O nome do último atendente pode ser igual ao de outra conta. Guarde o login da resposta. */
export async function atendimentoComAutor(
  slugs: string[],
  cortes?: Record<string, string>,
  registros?: MessageRecord[],
  contatos?: Contacts,
): Promise<AtendimentoComAutor | null> {
  const resolvidas = cortes ?? (await readTriage()).resolved;
  if (!slugs.some((s) => resolvidas[s])) return null;
  const [lista, agenda] = await Promise.all([
    registros ?? Promise.all(slugs.map(readGroupRecords)).then((listas) => listas.flat()),
    contatos ?? buildContacts(),
  ]);
  const resumo = await ultimoAtendimento(slugs, resolvidas, lista, agenda);
  if (!resumo) return null;
  const corte = Date.parse(resumo.resolvidoEm);
  let resposta: MessageRecord | undefined;
  let ultima = -Infinity;
  for (const m of lista) {
    const data = Date.parse(m.timestamp);
    if (!m.sender || m.type === 'event' || !(data >= ultima && data <= corte)) continue;
    if (!m.fromMe && roleOf(agenda, numberFromJid(m.sender)) === 'client') continue;
    resposta = m;
    ultima = data;
  }
  return resposta?.fromMe ? { ...resumo, autor: carimbo(resposta) } : resumo;
}

/** A delegação só lista contas ativas. Na autoria, preserva também quem já saiu da equipe. */
export async function leitorDaConversa(
  { eu, equipe }: Equipe,
  registros: Carimbo[],
): Promise<LeitorConversa> {
  const donoLogin = process.env.PANEL_USER?.trim() || null;
  // A versão da conta vai nas chaves do navegador (rascunho, falha, nota): um login
  // apagado e recriado não recupera os dados do anterior (ver identidadeConta).
  const versao = eu === DONO ? null : ((await acharUsuario(eu))?.versao ?? null);
  const conhecidos = new Set([eu, donoLogin, ...equipe.map((u) => u.id)]);
  const faltantes = new Set<string>();
  for (const m of registros) {
    if (m.fromMe && m.ator === 'painel' && m.usuario && !conhecidos.has(m.usuario))
      faltantes.add(m.usuario);
  }
  if (!faltantes.size) return { eu, equipe, donoLogin, versao };
  const antigos = (await lerUsuarios())
    .filter((u) => faltantes.has(u.login))
    .map(({ login, nome }) => ({ id: login, nome }));
  return { eu, equipe: [...equipe, ...antigos], donoLogin, versao };
}

/** Busca e citação podem apontar para fora da janela carregada. Só lê os irmãos já autorizados. */
async function carimbos(slugs: string[], ids: Set<string>) {
  const porId = new Map<string, Carimbo>();
  if (!ids.size) return porId;
  for (const lista of await Promise.all(slugs.map(readGroupRecords))) {
    for (const m of lista) {
      if (m.fromMe && ids.has(m.id)) porId.set(m.id, carimbo(m));
    }
  }
  return porId;
}

export async function janelaComCitacoes(
  slugs: string[],
  opcoes: Parameters<typeof janelaDaConversa>[1],
): Promise<MensagemComCitacao[]> {
  const mensagens = await janelaDaConversa(slugs, opcoes);
  const ids = new Set(mensagens.flatMap((m) => (m.quotedId ? [m.quotedId] : [])));
  for (const m of mensagens) ids.delete(m.id);
  if (!ids.size) return mensagens;
  const porId = await carimbos(slugs, ids);
  return mensagens.map((m) => {
    const autorCitado = m.quotedId && porId.get(m.quotedId);
    return autorCitado ? { ...m, autorCitado } : m;
  });
}

export async function buscaComAutores(opcoes: Parameters<typeof buscarMensagens>[0]) {
  const busca = await buscarMensagens(opcoes);
  if (!opcoes.slug) return busca;
  const ids = new Set(busca.resultados.filter((r) => r.fromMe).map((r) => r.id));
  const porId = await carimbos([opcoes.slug], ids);
  return { ...busca, resultados: busca.resultados.map((r) => ({ ...r, ...porId.get(r.id) })) };
}
