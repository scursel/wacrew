import { type LookupAddress, lookup as lookupCb } from 'node:dns';
import { lookup } from 'node:dns/promises';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';

/**
 * Valida uma URL de origem para download antes de buscá-la (defesa contra SSRF).
 * Exige http(s) e resolve o host: rejeita loopback, redes privadas, link-local,
 * faixas reservadas e o endereço de metadados da nuvem. Senão um chamador com o
 * token faria o coletor buscar de serviços internos (127.0.0.1:4310,
 * 169.254.169.254, etc.).
 *
 * Só a validação não basta para baixar: use `downloadPublicUrl`, que revalida
 * cada redirect e o IP no momento da conexão (DNS pode mudar entre a checagem
 * e o download).
 */
export async function assertPublicHttpUrl(raw: string): Promise<URL> {
  const url = parseHttpUrl(raw);
  const host = bareHost(url);
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!ips.length) throw new Error('host não resolve');
  for (const ip of ips) {
    if (isBlockedIp(ip)) throw new Error('url aponta pra endereço interno/privado');
  }
  return url;
}

function parseHttpUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('url inválida');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('url deve ser http(s)');
  }
  return url;
}

/** `URL.hostname` devolve IPv6 literal entre colchetes (`[::1]`); tira os colchetes. */
function bareHost(url: URL): string {
  const h = url.hostname;
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}

/**
 * True para qualquer endereço que não seja unicast público: loopback, redes
 * privadas, link-local, CGNAT, multicast, faixas reservadas e de documentação,
 * e IPv6 que embute um desses IPv4 (mapeado, compatível, NAT64, 6to4).
 * Na dúvida (endereço que não parseia), bloqueia.
 */
export function isBlockedIp(ip: string): boolean {
  if (isIP(ip) === 4) return isBlockedV4(ip.split('.').map(Number));
  if (isIP(ip) === 6) {
    const bytes = parseV6(ip);
    return bytes ? isBlockedV6(bytes) : true;
  }
  return true;
}

function isBlockedV4(o: number[]): boolean {
  const [a, b, c] = o;
  if (o.length !== 4 || o.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === undefined || b === undefined || c === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true; // "this host" / privada / loopback
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64/10 (Tailscale/Railway)
  if (a === 169 && b === 254) return true; // link-local + metadados da nuvem
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12
  if (a === 192 && b === 168) return true; // 192.168/16
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0/24 (IETF), 192.0.2/24 (doc)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 (benchmark)
  if (a === 198 && b === 51 && c === 100) return true; // doc
  if (a === 203 && b === 0 && c === 113) return true; // doc
  if (a >= 224) return true; // multicast 224/4, reservada 240/4 e broadcast
  return false;
}

function isBlockedV6(x: number[]): boolean {
  const zero = (from: number, to: number) => x.slice(from, to).every((n) => n === 0);
  const v4 = (from: number) => x.slice(from, from + 4);
  // ::/96 (unspecified, loopback e IPv4-compatível) e ::ffff:0:0/96 (IPv4 mapeado)
  if (zero(0, 10) && ((x[10] === 0 && x[11] === 0) || (x[10] === 0xff && x[11] === 0xff))) {
    if (zero(0, 12)) return true; // :: , ::1 e o legado ::a.b.c.d
    return isBlockedV4(v4(12));
  }
  // NAT64 64:ff9b::/96 traduz para o IPv4 embutido
  if (x[0] === 0 && x[1] === 0x64 && x[2] === 0xff && x[3] === 0x9b && zero(4, 12)) {
    return isBlockedV4(v4(12));
  }
  // 6to4 2002::/16 carrega o IPv4 nos bytes 2..5
  if (x[0] === 0x20 && x[1] === 0x02) return isBlockedV4(v4(2));
  const first = x[0] ?? 0;
  if (first === 0xff) return true; // multicast ff00::/8
  if ((first & 0xfe) === 0xfc) return true; // ULA fc00::/7
  if (first === 0xfe && ((x[1] ?? 0) & 0xc0) === 0x80) return true; // link-local fe80::/10
  if (first === 0xfe && ((x[1] ?? 0) & 0xc0) === 0xc0) return true; // site-local fec0::/10 (obsoleto)
  if (x[0] === 0x20 && x[1] === 0x01 && x[2] === 0x0d && x[3] === 0xb8) return true; // doc 2001:db8::/32
  return false;
}

/** IPv6 em texto → 16 bytes, ou null se não parsear. Aceita `::` e IPv4 no fim. */
function parseV6(raw: string): number[] | null {
  let s = raw.toLowerCase();
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);
  let tail: number[] = [];
  const lastColon = s.lastIndexOf(':');
  const last = s.slice(lastColon + 1);
  if (last.includes('.')) {
    if (isIP(last) !== 4) return null;
    tail = last.split('.').map(Number);
    s = `${s.slice(0, lastColon + 1)}0:0`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const toGroups = (part: string) => (part ? part.split(':') : []);
  const head = toGroups(halves[0] ?? '');
  const rest = halves.length === 2 ? toGroups(halves[1] ?? '') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  const bytes: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const n = Number.parseInt(g, 16);
    bytes.push(n >> 8, n & 0xff);
  }
  if (tail.length) bytes.splice(12, 4, ...tail);
  return bytes;
}

export interface DownloadOptions {
  /** Teto de bytes; passou disso, aborta e lança `DownloadError` com status 413. */
  maxBytes: number;
  /** Tempo total (conexão + redirects + corpo). Default 30 s. */
  timeoutMs?: number;
  /** Default 5. */
  maxRedirects?: number;
  /** Só para teste: troca a regra de bloqueio de IP. */
  isBlocked?: (ip: string) => boolean;
}

/** Erro de download com o status HTTP que a API de controle deve devolver. */
export class DownloadError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * Baixa uma URL pública com as defesas contra SSRF aplicadas a cada passo:
 * - cada redirect é seguido à mão e o destino é validado de novo;
 * - o IP é checado no `lookup` do socket, o mesmo que a conexão usa, então
 *   trocar o DNS entre a validação e o download não fura a trava;
 * - o corpo é lido em stream e cortado no teto de bytes;
 * - há tempo máximo para a operação inteira.
 */
export async function downloadPublicUrl(raw: string, opts: DownloadOptions): Promise<Buffer> {
  const blocked = opts.isBlocked ?? isBlockedIp;
  const maxRedirects = opts.maxRedirects ?? 5;
  const deadline = AbortSignal.timeout(opts.timeoutMs ?? 30_000);
  let current = raw;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let url: URL;
    try {
      url = parseHttpUrl(current);
    } catch (e) {
      throw new DownloadError(e instanceof Error ? e.message : 'url inválida', 400);
    }
    const host = bareHost(url);
    if (isIP(host) && blocked(host)) {
      throw new DownloadError('url aponta pra endereço interno/privado', 400);
    }
    const res = await get(url, blocked, deadline);
    const status = res.statusCode ?? 0;
    if (status >= 300 && status < 400 && res.headers.location) {
      res.resume();
      current = new URL(res.headers.location, url).toString();
      continue;
    }
    if (status < 200 || status >= 300) {
      res.resume();
      throw new DownloadError(`download falhou: HTTP ${status}`, 502);
    }
    return readCapped(res, opts.maxBytes, deadline);
  }
  throw new DownloadError('redirects demais', 502);
}

function get(
  url: URL,
  blocked: (ip: string) => boolean,
  signal: AbortSignal,
  post?: { body: string; headers: Record<string, string> },
): Promise<IncomingMessage> {
  const request = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = request(url, {
      method: post ? 'POST' : 'GET',
      headers: post?.headers,
      signal,
      lookup: (hostname, options, cb) => {
        lookupCb(hostname, { ...options, all: true }, (err, addresses) => {
          if (err) return cb(err, '', 0);
          const list = addresses as LookupAddress[];
          const bad = list.find((a) => blocked(a.address));
          if (!list.length || bad) {
            return cb(new DownloadError('url aponta pra endereço interno/privado', 400), '', 0);
          }
          if ((options as { all?: boolean }).all)
            return (cb as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
          const first = list[0] as LookupAddress;
          cb(null, first.address, first.family);
        });
      },
    });
    req.on('response', resolve);
    req.on('error', (err) => {
      if (err instanceof DownloadError) reject(err);
      else if (signal.aborted) reject(new DownloadError('download excedeu o tempo limite', 504));
      else reject(new DownloadError(`download falhou: ${err.message}`, 502));
    });
    req.end(post?.body);
  });
}

async function readCapped(
  res: IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const declared = Number(res.headers['content-length'] ?? 0);
  const tooBig = () =>
    new DownloadError(`arquivo excede o limite de ${Math.round(maxBytes / 1024 / 1024)} MB`, 413);
  if (declared > maxBytes) {
    res.destroy();
    throw tooBig();
  }
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    for await (const chunk of res) {
      total += (chunk as Buffer).length;
      if (total > maxBytes) {
        res.destroy();
        throw tooBig();
      }
      chunks.push(chunk as Buffer);
    }
  } catch (e) {
    if (e instanceof DownloadError) throw e;
    if (signal.aborted) throw new DownloadError('download excedeu o tempo limite', 504);
    throw new DownloadError('download interrompido', 502);
  }
  return Buffer.concat(chunks);
}

/** Envia webhook sem seguir redirects; valida o IP usado pela conexão. */
export async function postPublicUrl(
  raw: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
): Promise<number> {
  let url: URL;
  try {
    url = parseHttpUrl(raw);
  } catch (err) {
    throw new DownloadError(err instanceof Error ? err.message : 'url inválida', 400);
  }
  const host = bareHost(url);
  if (isIP(host) && isBlockedIp(host))
    throw new DownloadError('url aponta pra endereço interno/privado', 400);
  const response = await get(url, isBlockedIp, AbortSignal.timeout(timeoutMs), { body, headers });
  response.resume();
  return response.statusCode ?? 0;
}
