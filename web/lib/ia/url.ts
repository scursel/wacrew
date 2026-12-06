/**
 * Validação de URL para endpoints de IA e coletores: o que a tela e as rotas
 * de configuração aceitam nunca pode alcançar metadata de nuvem, link-local,
 * nem o Control Server local sem autenticação (`127.0.0.1:4310`).
 */

export interface UrlValida {
  protocol: "http:" | "https:";
  hostname: string;
  port: string;
  /** URL normalizada (sem barra final), pronta para `fetch`. */
  href: string;
}

const HOSTS_METADATA = new Set([
  "metadata.google.internal",
  "169.254.169.254",
  "metadata.google.com",
]);

type TipoLiteral = "loopback" | "link-local" | null;

/** Reconhece IPv4/IPv6 literais de loopback e link-local (169.254.0.0/16). */
function literalIp(hostname: string): TipoLiteral {
  const m4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (m4) {
    const a = Number(m4[1]);
    const b = Number(m4[2]);
    if (a === 127) return "loopback";
    if (a === 169 && b === 254) return "link-local";
    return null;
  }
  const h = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "::1" || h === "::") return "loopback";
  if (/^::ffff:(?:127\.|7f00:)/.test(h)) return "loopback";
  if (/^::ffff:(?:169\.254\.|a9fe:)/.test(h)) return "link-local";
  if (/^fe80:/i.test(h)) return "link-local";
  return null;
}

function portaLiteral(u: URL): string {
  return u.port || (u.protocol === "https:" ? "443" : "80");
}

/**
 * Valida e normaliza uma URL de endpoint. Lança com motivo legível quando
 * bloqueada. `permitirLoopback` existe para o caso do 9router local (a tela
 * pré-carrega `http://localhost:20128/v1`); mesmo com loopback liberado, a
 * porta 4310 (Control Server) e link-local continuam bloqueados.
 */
export function validarUrlIA(raw: string, opts: { permitirLoopback?: boolean } = {}): UrlValida {
  const clean = raw.trim().replace(/\/+$/, "");
  let u: URL;
  try {
    u = new URL(clean);
  } catch {
    throw new Error("URL inválida");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("URL deve usar http:// ou https://");
  }
  const hostname = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (HOSTS_METADATA.has(hostname)) throw new Error("endereço de metadata não é permitido");
  if (portaLiteral(u) === "4310") throw new Error("a porta 4310 (API de controle) não é acessível por configuração");

  const tipo = literalIp(hostname);
  if (tipo === "link-local") throw new Error("endereço de rede local não é permitido");
  if (tipo === "loopback" && !opts.permitirLoopback) throw new Error("endereço de loopback não é permitido");

  return {
    protocol: u.protocol,
    hostname,
    port: portaLiteral(u),
    href: clean,
  };
}

/** `localhost`/loopback é aceito por padrão para o 9router local (não a 4310). */
export function validarUrl9router(raw: string): UrlValida {
  return validarUrlIA(raw, { permitirLoopback: true });
}
