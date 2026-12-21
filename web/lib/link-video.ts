/**
 * Link de vídeo que o `assistir_video` aceita baixar (defesa contra SSRF). O link
 * vem de quem chama a tool e o yt-dlp busca o que receber, então só passa:
 * - http(s), sem usuário/senha e sem porta fora do padrão;
 * - host do YouTube, Instagram ou TikTok (o domínio ou um subdomínio dele);
 * - host que resolve só para IP público (a regra de `isBlockedIp` do coletor:
 *   loopback, redes privadas, link-local/metadata, CGNAT, reservadas).
 * `conferirLinkDeVideo` ainda segue os redirects à mão e aplica a mesma regra a
 * cada salto, antes de o link chegar ao yt-dlp.
 * Sem import com alias: este módulo é usado pelo MCP, que roda sob tsx.
 */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { isBlockedIp } from '../../src/control/safe-url';

/** Domínios cujos links o `assistir_video` baixa; subdomínios valem (www., m., vm.). */
export const DOMINIOS_DE_VIDEO = ['youtube.com', 'youtu.be', 'instagram.com', 'tiktok.com'] as const;

export type ResolverDns = (host: string) => Promise<string[]>;

export interface DepsLinkVideo {
  /** Resolve o host em IPs. Padrão: DNS do sistema, todos os endereços. */
  resolver?: ResolverDns;
}

export interface DepsConferirLink extends DepsLinkVideo {
  fetchFn?: typeof fetch;
  /** Default 5. */
  maxSaltos?: number;
  /** Tempo de cada pedido de conferência. Default 10 s. */
  timeoutMs?: number;
}

const resolverPadrao: ResolverDns = async (host) => (await lookup(host, { all: true })).map((a) => a.address);

function recusa(motivo: string): Error {
  return new Error(`link de vídeo não é permitido: ${motivo}`);
}

function hostPermitido(host: string): boolean {
  return DOMINIOS_DE_VIDEO.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Valida um link (ou um salto de redirect) e devolve a URL. Lança com o motivo
 * quando recusa; nunca faz pedido HTTP, só a consulta de DNS do host permitido.
 */
export async function validarLinkDeVideo(raw: string, deps: DepsLinkVideo = {}): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error('link inválido para baixar o vídeo');
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw new Error('só aceito link http(s) para baixar o vídeo');
  }
  if (u.username || u.password) throw recusa('link com usuário/senha');
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (isIP(host) || !hostPermitido(host)) {
    throw recusa(`só baixo vídeo de ${DOMINIOS_DE_VIDEO.join(', ')} (veio ${host || 'host vazio'})`);
  }
  if (u.port) throw recusa(`porta ${u.port} fora do padrão`);

  let ips: string[];
  try {
    ips = await (deps.resolver ?? resolverPadrao)(host);
  } catch {
    throw recusa(`o host ${host} não resolve`);
  }
  if (!ips.length) throw recusa(`o host ${host} não resolve`);
  if (ips.some((ip) => isBlockedIp(ip))) throw recusa(`o host ${host} aponta para endereço interno`);
  return u;
}

/**
 * Confere o link inteiro antes do yt-dlp: valida, faz HEAD sem seguir redirect e
 * valida cada `Location` do mesmo jeito. Devolve o link ORIGINAL (o yt-dlp segue
 * os mesmos redirects, agora conferidos; trocar pelo destino final quebraria link
 * curto que cai em página de login). Falha de rede recusa: sem conferir, não baixa.
 */
export async function conferirLinkDeVideo(raw: string, deps: DepsConferirLink = {}): Promise<string> {
  const fetchFn = deps.fetchFn ?? fetch;
  const maxSaltos = deps.maxSaltos ?? 5;
  let atual = await validarLinkDeVideo(raw, deps);
  for (let salto = 0; salto <= maxSaltos; salto++) {
    let res: Response;
    try {
      res = await fetchFn(atual.toString(), {
        method: 'HEAD',
        redirect: 'manual',
        signal: AbortSignal.timeout(deps.timeoutMs ?? 10_000),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`não consegui conferir o link do vídeo antes de baixar: ${msg.slice(0, 200)}`);
    }
    await res.body?.cancel().catch(() => {});
    const location = res.headers.get('location');
    if (res.status < 300 || res.status >= 400 || !location) return raw.trim();
    let proximo: string;
    try {
      proximo = new URL(location, atual).toString();
    } catch {
      throw recusa('redirect com destino inválido');
    }
    atual = await validarLinkDeVideo(proximo, deps);
  }
  throw recusa('redirects demais');
}
