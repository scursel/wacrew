import { cookies, headers } from 'next/headers';
import { cache } from 'react';
import type { Contacts } from '../contacts';
import { resolverIrmaosDmDe } from '../dm-conversa';
import { slugCanonicoDm, slugsIrmaosDeDm } from '../dm-irmaos';
import { chaveDe, separarChave } from '../linhas';
import { registroDeLinhas } from '../paths';
import { credenciaisDoDono, donoPorBasic } from './autenticar';
import { identidadeConta } from './conta';
import { lerAtribuicoes } from './atribuicoes';
import { departamentosDe, lerDepartamentos } from './departamentos';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { chaveDeSessao, lerSessao, SESSION_COOKIE } from './sessao';
import { acharUsuario, type Usuario } from './usuarios';

/**
 * Multi-linha (fatia 2): os conjuntos de chats guardam CHAVES completas
 * (slug legado na padrão, `<linha>--<slug>` nas demais) e os irmãos de DM
 * só são irmãos dentro da mesma linha — o mesmo `dm-<tel>` na outra linha
 * é outra conversa, nunca liberada por tabela.
 */
function purosDaLinha(linha: string, existentes: ReadonlySet<string>): Set<string> {
  const registro = registroDeLinhas();
  const out = new Set<string>();
  for (const e of existentes) {
    const s = separarChave(e, registro);
    if (s.linha === linha) out.add(s.slug);
  }
  return out;
}

export class ErroHttp extends Error {
  constructor(
    public status: number,
    mensagem: string,
  ) {
    super(mensagem);
  }
}

export interface Atendente {
  usuario: Usuario;
  /** Slugs liberados já com os irmãos de DM (telefone × LID). */
  chats: Set<string>;
}

/** O WhatsApp às vezes parte o privado da mesma pessoa em telefone e LID: os dois valem (só na mesma linha). */
export function chatsEfetivos(chats: string[], c: Contacts, existentes: ReadonlySet<string>): Set<string> {
  const registro = registroDeLinhas();
  const out = new Set<string>();
  for (const entrada of chats) {
    const { linha, slug } = separarChave(entrada, registro);
    out.add(chaveDe(linha, slug, registro));
    for (const s of slugsIrmaosDeDm(slug, c, purosDaLinha(linha, existentes))) out.add(chaveDe(linha, s, registro));
  }
  return out;
}

/** Chaves da mesma conversa (DM partida em telefone × LID) que o atendente pode ver, a própria incluída. */
export function irmaosPermitidos(
  chats: ReadonlySet<string>,
  chaveOuSlug: string,
  c: Contacts,
  existentes: ReadonlySet<string>,
): string[] {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  const propria = chaveDe(linha, slug, registro);
  const out = slugsIrmaosDeDm(slug, c, purosDaLinha(linha, existentes))
    .map((s) => chaveDe(linha, s, registro))
    .filter((ch) => ch === propria || chats.has(ch));
  return out.includes(propria) ? out : [propria, ...out];
}

export const slugCanonico = slugCanonicoDm;

/** Atendente vê todas as conversas existentes; `Usuario.chats` fica no arquivo, sem leitura. */
export async function atendentePeloToken(token: string | undefined): Promise<Atendente | null> {
  const cred = credenciaisDoDono();
  const chave = chaveDeSessao();
  if (!cred || !chave || !token) return null;
  const s = lerSessao(token, chave);
  if (!s || s.p !== 'atendente') return null;
  const usuario = await acharUsuario(s.u);
  if (!usuario || !usuario.ativo || usuario.versao !== s.v) return null;
  const todos = await slugsExistentes();
  if (!usuario.restringirDepartamentos) {
    return { usuario, chats: new Set(todos) };
  }
  const [deptos, atribuicoes, contatos] = await Promise.all([
    lerDepartamentos(),
    lerAtribuicoes(),
    contatosDeIdentidade(),
  ]);
  const meus = new Set(departamentosDe(deptos, usuario.login));
  const permitidos = new Set<string>();
  const registro = registroDeLinhas();
  for (const chave of todos) {
    const { linha, slug } = separarChave(chave, registro);
    const canonico = /^dm-\d+$/.test(slug)
      ? chaveDe(linha, slugCanonico(slugsIrmaosDeDm(slug, contatos, purosDaLinha(linha, todos)), contatos), registro)
      : chaveDe(linha, slug, registro);
    const atrib = atribuicoes[canonico];
    if (atrib?.responsavel === usuario.login || (atrib?.departamento && meus.has(atrib.departamento))) {
      permitidos.add(chave);
    }
  }
  return { usuario, chats: permitidos };
}

/**
 * Rotas da área revalidam a sessão por conta própria (não confiam só no
 * proxy). O cookie sai de `cookies()`, o mesmo leitor do proxy e das páginas.
 */
export async function atendenteDoPedido(): Promise<Atendente> {
  const a = await atendentePeloToken((await cookies()).get(SESSION_COOKIE)?.value);
  if (!a) throw new ErroHttp(401, 'Autenticação necessária.');
  return a;
}

/** Layout e página da mesma renderização dividem a mesma checagem. */
export const atendenteDaPagina = cache(async (): Promise<Atendente | null> => {
  return atendentePeloToken((await cookies()).get(SESSION_COOKIE)?.value);
});

/** `irmaosPermitidos` com contatos e diretórios do coletor (em cache); grupo não paga a leitura. */
export async function irmaosLiberados(a: Atendente, chaveOuSlug: string): Promise<string[]> {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  const chave = chaveDe(linha, slug, registro);
  if (!/^dm-\d+$/.test(slug)) return [chave];
  return irmaosPermitidos(a.chats, chave, await contatosDeIdentidade(), await slugsExistentes());
}

/**
 * Irmãos de DM (telefone × LID) da MESMA linha, já filtrados pela permissão de
 * quem chama: o dono vê todos; o atendente, só os liberados para ele — a rota
 * nunca grava nem devolve chave de irmão sem acesso. A chave completa é
 * resolvida com `resolverIrmaosDmDe` (ciente de linha: `oficina--dm-…` não é
 * slug puro e `slugsIrmaosDeDm` sozinho a perderia).
 */
export function irmaosAutorizados(
  atendente: Pick<Atendente, 'chats'> | null,
  chaveOuSlug: string,
  c: Contacts,
  existentes: ReadonlySet<string>,
): string[] {
  if (atendente) return irmaosPermitidos(atendente.chats, chaveOuSlug, c, existentes);
  return resolverIrmaosDmDe(chaveOuSlug, c, existentes).irmaos;
}

/** Chat fora da lista responde como inexistente. A comparação é pela chave completa da conversa. */
export function exigirChat(a: Atendente, chaveOuSlug: string): void {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  if (!a.chats.has(chaveDe(linha, slug, registro))) throw new ErroHttp(404, 'não encontrado');
}

/** Só a página pode aguardar a primeira mensagem antes de existir a pasta da DM. */
export async function podeAbrirChat(a: Atendente, chave: string): Promise<boolean> {
  if (a.chats.has(chave)) return true;
  const { slug } = separarChave(chave, registroDeLinhas());
  if (!/^dm-\d+$/.test(slug) || (await slugsExistentes()).has(chave)) return false;
  return (await lerAtribuicoes())[chave]?.responsavel === a.usuario.login;
}

/** O cookie é compartilhado entre abas. A área do dono também admite administradores. */
export async function conflitoDeConta(esperada: unknown, usuario?: Pick<Usuario, 'login' | 'versao'>) {
  if (esperada == null) return null; // Integrações sem identidade do navegador.
  const cred = credenciaisDoDono();
  if (!usuario && cred && !donoPorBasic((await headers()).get('authorization'), cred)) {
    const chave = chaveDeSessao();
    const token = (await cookies()).get(SESSION_COOKIE)?.value;
    const sessao = token && chave ? lerSessao(token, chave) : null;
    if (sessao?.p === 'atendente') usuario = { login: sessao.u, versao: sessao.v };
  }
  const atual = identidadeConta(usuario?.login ?? '@dono', process.env.PANEL_USER?.trim(), usuario?.versao);
  return esperada === atual ? null : Response.json(
    { error: 'Sua sessão trocou de conta. Recarregue a página antes de enviar.' },
    { status: 409 },
  );
}

export function respostaDeErro(e: unknown): Response {
  if (e instanceof ErroHttp) return Response.json({ error: e.message }, { status: e.status });
  console.error('[atendimento]', e);
  return Response.json({ error: 'erro interno' }, { status: 500 });
}

/** Chave canônica de cada chat liberado (agrupa a DM partida na lista e no aguardando; irmãos só na mesma linha). */
export async function canonicoDoAtendente(a: Atendente): Promise<(chaveOuSlug: string) => string> {
  const registro = registroDeLinhas();
  const ehDm = (entrada: string) => /^dm-\d+$/.test(separarChave(entrada, registro).slug);
  if (![...a.chats].some(ehDm)) return (s) => s;
  const [c, existentes] = await Promise.all([contatosDeIdentidade(), slugsExistentes()]);
  return (entrada) => {
    const { linha, slug } = separarChave(entrada, registro);
    if (!/^dm-\d+$/.test(slug)) return chaveDe(linha, slug, registro);
    const irmaos = irmaosPermitidos(a.chats, entrada, c, existentes);
    const puros = irmaos.map((ch) => separarChave(ch, registro).slug);
    return chaveDe(linha, slugCanonico(puros, c), registro);
  };
}
