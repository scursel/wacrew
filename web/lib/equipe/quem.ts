import { cookies, headers } from 'next/headers';
import { slugsIrmaosDeDm } from '../dm-irmaos';
import { chaveDe, separarChave } from '../linhas';
import { registroDeLinhas } from '../paths';
import { inicioDaRepeticao } from '../resposta-controle';
import { ErroHttp, slugCanonico } from './acesso';
import { DONO, registrar } from './atribuicoes';
import { credenciaisDoDono, type Quem, quemDoPedido, quemPelaSessao } from './autenticar';
import { lerNomeDono } from './departamentos';
import { contatosDeIdentidade, slugsExistentes } from './identidade';
import { chaveDeSessao, SESSION_COOKIE } from './sessao';
import { acharUsuario } from './usuarios';

export interface QuemAtende {
  id: string;
  nome: string;
  papel: 'dono' | 'atendente';
}

export async function quemAtendeDoPedido(): Promise<QuemAtende> {
  const cred = credenciaisDoDono();
  // Sem PANEL_USER/PANEL_PASS o painel é local e aberto: o proxy já trata todo pedido como do dono.
  if (!cred) return { id: DONO, nome: await lerNomeDono(), papel: 'dono' };
  const chave = chaveDeSessao();
  if (!chave) throw new ErroHttp(401, 'Autenticação necessária.');
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const quem = await quemPelaSessao(token, cred, acharUsuario, chave);
  if (!quem) throw new ErroHttp(401, 'Autenticação necessária.');
  if (quem.papel === 'dono') return { id: DONO, nome: await lerNomeDono(), papel: 'dono' };
  const usuario = await acharUsuario(quem.login);
  if (!usuario || !usuario.ativo) throw new ErroHttp(401, 'Autenticação necessária.');
  return { id: usuario.login, nome: usuario.nome, papel: 'atendente' };
}

/**
 * Quem faz o pedido na área do dono: o dono (Basic ou cookie) ou uma conta com acesso
 * de administrador. Sem login configurado (dev local) o painel é aberto e vale o dono.
 */
export async function quemNoPainel(): Promise<Quem | null> {
  const cred = credenciaisDoDono();
  if (!cred) return { papel: 'dono', login: process.env.PANEL_USER?.trim() || 'você' };
  return quemDoPedido((await headers()).get('authorization'), (await cookies()).get(SESSION_COOKIE)?.value, cred);
}

/** Canônico por chave completa: irmãos de DM só dentro da mesma linha (multi-linha). */
export async function canonicoGlobal(): Promise<(chaveOuSlug: string) => string> {
  const [existentes, contatos] = await Promise.all([slugsExistentes(), contatosDeIdentidade()]);
  const registro = registroDeLinhas();
  return (entrada) => {
    const { linha, slug } = separarChave(entrada, registro);
    if (!/^dm-\d+$/.test(slug)) return chaveDe(linha, slug, registro);
    const puros = new Set<string>();
    for (const e of existentes) {
      const s = separarChave(e, registro);
      if (s.linha === linha) puros.add(s.slug);
    }
    return chaveDe(linha, slugCanonico(slugsIrmaosDeDm(slug, contatos, puros), contatos), registro);
  };
}

/** O envio já aconteceu: erro na atribuição não pode transformá-lo em falha. */
export async function registrarResposta(slug: string, por: string, dados: Record<string, unknown>): Promise<void> {
  try {
    await registrar((await canonicoGlobal())(slug), { tipo: 'responder', por, ...inicioDaRepeticao(dados) });
  } catch (e) {
    console.error('[atribuição] não foi possível registrar resposta', e);
  }
}
