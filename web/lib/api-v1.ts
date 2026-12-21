import { createHash, timingSafeEqual } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { ErroAntiFlood } from "@/lib/anti-flood-feedback";
import { idDaLinhaPadrao, separarChave } from "@/lib/linhas";
import { DATA_DIR, linhaResolvida, registroDeLinhas } from "@/lib/paths";

/**
 * Núcleo da API pública v1: autenticação por Bearer com escopo, CORS opcional,
 * limite de taxa, idempotência de escrita e formato único de resposta.
 *
 * Por que existir, se o painel já tem rotas: as rotas do painel nasceram para o
 * próprio painel — autenticam por Basic/cookie, têm nomes de verbo (`/api/send`,
 * `/api/edit-message`) e formatos que mudam conforme a tela precisou. Isto aqui é
 * a superfície estável para consumo externo, com contrato versionado.
 */

export type Escopo = "read" | "write";

interface TokenRegistrado {
  id: string;
  nome: string;
  /** sha256 do token em hex — o valor cru só existe no momento em que é gerado. */
  hash: string;
  escopos: Escopo[];
  criadoEm: string;
  revogadoEm?: string | null;
}

const ARQUIVO_TOKENS = join(DATA_DIR, "api-tokens.json");

// Cache dos tokens com invalidação por conteúdo: reler o arquivo a cada request
// seria I/O à toa, mas segurar em memória para sempre faria uma revogação só
// valer no próximo deploy.
let cacheTokens: { emMs: number; lista: TokenRegistrado[] } | null = null;
const TTL_CACHE_MS = 10_000;

async function carregarTokens(): Promise<TokenRegistrado[]> {
  const agora = Date.now();
  if (cacheTokens && agora - cacheTokens.emMs < TTL_CACHE_MS) return cacheTokens.lista;
  let lista: TokenRegistrado[] = [];
  try {
    const bruto = JSON.parse(await readFile(ARQUIVO_TOKENS, "utf8")) as {
      tokens?: TokenRegistrado[];
    };
    lista = (bruto.tokens ?? []).filter((t) => !t.revogadoEm);
  } catch {
    lista = []; // sem arquivo = nenhuma credencial válida (fail closed)
  }
  cacheTokens = { emMs: agora, lista };
  return lista;
}

export function hashDeToken(cru: string): string {
  return createHash("sha256").update(cru, "utf8").digest("hex");
}

/** Comparação em tempo constante — evita distinguir tokens pelo tempo de resposta. */
function iguais(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

async function autenticar(req: Request): Promise<TokenRegistrado | null> {
  const header = req.headers.get("authorization") ?? "";
  const [esquema, valor] = header.split(" ");
  if (esquema !== "Bearer" || !valor) return null;
  const hash = hashDeToken(valor);
  for (const t of await carregarTokens()) {
    if (iguais(t.hash, hash)) return t;
  }
  return null;
}

// ── Limite de taxa ────────────────────────────────────────────────────────────
// Janela fixa por token, em memória. Suficiente para conter cliente com laço
// desgovernado; não pretende ser defesa contra abuso distribuído.
const JANELA_MS = 60_000;
export const TETO_PADRAO_REQUISICOES = 120;

function inteiroPositivo(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Lê `WAC_API_RATE_LIMIT`. Ausente, vazio, não numérico ou < 1 cai no padrão (120):
 * sem isso `Number("abc")` dá NaN (todo request depois do primeiro leva 429) e
 * `Number("")` dá 0.
 */
export function parseRateLimit(raw: string | undefined): number {
  return inteiroPositivo(raw) ?? TETO_PADRAO_REQUISICOES;
}

function lerTeto(raw: string | undefined): number {
  const teto = parseRateLimit(raw);
  // Roda no carregamento do módulo, então o aviso sai uma vez só.
  if (raw !== undefined && inteiroPositivo(raw) === null) {
    console.warn(
      `[api-v1] WAC_API_RATE_LIMIT=${JSON.stringify(raw)} inválido, usando ${teto} requisições/min`,
    );
  }
  return teto;
}

const TETO_PADRAO = lerTeto(process.env.WAC_API_RATE_LIMIT);
const contadores = new Map<string, { ate: number; usos: number }>();

function dentroDoLimite(tokenId: string): { ok: boolean; restante: number; resetEm: number } {
  const agora = Date.now();
  let atual = contadores.get(tokenId);
  if (!atual || agora > atual.ate) {
    atual = { ate: agora + JANELA_MS, usos: 0 };
    contadores.set(tokenId, atual);
  }
  atual.usos += 1;
  return {
    ok: atual.usos <= TETO_PADRAO,
    restante: Math.max(0, TETO_PADRAO - atual.usos),
    resetEm: atual.ate,
  };
}

// ── Idempotência ──────────────────────────────────────────────────────────────
// Envio duplicado é o erro caro desta API: um retry cego coloca a mesma mensagem
// duas vezes no chat de um cliente. Com Idempotency-Key, a segunda chamada
// devolve a resposta da primeira em vez de enviar de novo.
const TTL_IDEMPOTENCIA_MS = 24 * 60 * 60_000;
const respostasIdempotentes = new Map<string, { emMs: number; corpo: unknown; status: number }>();
// Requisições com a chave ainda em andamento. Uma segunda chamada concorrente
// (duplo clique, retry por timeout) espera esta promise e replica a resposta.
const emAndamento = new Map<string, Promise<void>>();
// Limite da espera por uma execução em voo. Se ela não terminar nesse prazo, a
// requisição devolve 409 (conflict) para repetir com a mesma chave — executar por
// conta própria reenviará a mensagem ao cliente quando o dono terminar.
function esperaIdempotenciaMs(): number {
  const n = Number(process.env.WAC_IDEMPOTENCIA_ESPERA_MS);
  return Number.isFinite(n) && n > 0 ? n : 30_000;
}

function limparIdempotencia(agora: number): void {
  for (const [k, v] of respostasIdempotentes) {
    if (agora - v.emMs > TTL_IDEMPOTENCIA_MS) respostasIdempotentes.delete(k);
  }
}

// ── CORS ──────────────────────────────────────────────────────────────────────
// Desligado por padrão. Só faz sentido quando o consumidor é front puro chamando
// direto do navegador; com backend próprio no meio, CORS não entra na conta.
function origensPermitidas(): string[] {
  return (process.env.WAC_API_CORS_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function aplicarCors(req: Request, res: NextResponse): NextResponse {
  const origem = req.headers.get("origin");
  if (!origem) return res;
  const permitidas = origensPermitidas();
  if (!permitidas.includes(origem) && !permitidas.includes("*")) return res;
  res.headers.set("access-control-allow-origin", origem);
  res.headers.set("vary", "origin");
  res.headers.set("access-control-allow-methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
  res.headers.set("access-control-allow-headers", "authorization,content-type,idempotency-key");
  res.headers.set("access-control-max-age", "86400");
  return res;
}

// ── Respostas ─────────────────────────────────────────────────────────────────

export type CodigoErro =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_request"
  | "rate_limited"
  | "conflict"
  | "internal";

const STATUS_DE: Record<CodigoErro, number> = {
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  invalid_request: 400,
  rate_limited: 429,
  conflict: 409,
  internal: 500,
};

export class ErroApi extends Error {
  constructor(
    readonly codigo: CodigoErro,
    message: string,
    readonly detalhes?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function respostaErro(codigo: CodigoErro, message: string, detalhes?: unknown) {
  return NextResponse.json(
    { error: { code: codigo, message, ...(detalhes ? { details: detalhes } : {}) } },
    { status: STATUS_DE[codigo] },
  );
}

/** Envelope de sucesso. Lista sempre em `data`; paginação em `page`. */
export function respostaOk(
  data: unknown,
  extra?: { page?: { next: string | null; hasMore: boolean } },
) {
  return NextResponse.json({ data, ...(extra?.page ? { page: extra.page } : {}) });
}

// ── Wrapper ───────────────────────────────────────────────────────────────────

export interface Contexto {
  req: Request;
  token: TokenRegistrado;
  /** Chave de idempotência da requisição, quando enviada. */
  chaveIdempotencia: string | null;
}

/**
 * Embrulha um handler com autenticação, escopo, limite de taxa, CORS e
 * tratamento de erro. Handlers só cuidam da regra de negócio.
 */
export function rota(
  escopoExigido: Escopo,
  handler: (ctx: Contexto) => Promise<NextResponse>,
) {
  return async (req: Request): Promise<NextResponse> => {
    try {
      const token = await autenticar(req);
      if (!token) {
        return aplicarCors(req, respostaErro("unauthorized", "token ausente ou inválido"));
      }
      if (!token.escopos.includes(escopoExigido)) {
        return aplicarCors(
          req,
          respostaErro("forbidden", `este token não tem escopo "${escopoExigido}"`),
        );
      }
      const limite = dentroDoLimite(token.id);
      if (!limite.ok) {
        const res = respostaErro("rate_limited", "limite de requisições excedido");
        res.headers.set("retry-after", String(Math.ceil((limite.resetEm - Date.now()) / 1000)));
        return aplicarCors(req, res);
      }

      const chave = req.headers.get("idempotency-key");
      // A chave vale por token + escopo + caminho: reusar a mesma chave noutra rota
      // é outra operação, não replay desta.
      const chaveIdem = chave && escopoExigido === "write"
        ? `${token.id}:${escopoExigido}:${new URL(req.url).pathname}:${chave}`
        : null;
      let concluir: () => void = () => {};
      // Só a requisição dona da chave em voo a remove ao terminar.
      let dona = false;
      if (chaveIdem) {
        limparIdempotencia(Date.now());
        // Espera a execução em voo com a mesma chave. Se ela terminar sem
        // resposta cacheada (erro ou status >= 400), esta requisição executa.
        // Sem await entre o get e o set abaixo, só uma fica como dona.
        while (true) {
          const anterior = respostasIdempotentes.get(chaveIdem);
          if (anterior) {
            const res = NextResponse.json(anterior.corpo, { status: anterior.status });
            res.headers.set("idempotent-replay", "true");
            return aplicarCors(req, res);
          }
          const voo = emAndamento.get(chaveIdem);
          if (!voo) break;
          let timer: ReturnType<typeof setTimeout> | undefined;
          const expirou = await Promise.race([
            voo.then(() => false),
            new Promise<boolean>((r) => {
              timer = setTimeout(() => r(true), esperaIdempotenciaMs());
            }),
          ]).finally(() => clearTimeout(timer));
          if (expirou) {
            const res = respostaErro(
              "conflict",
              "requisição com esta Idempotency-Key ainda em andamento; repita com a mesma chave",
            );
            res.headers.set("retry-after", "5");
            return aplicarCors(req, res);
          }
        }
        if (!emAndamento.has(chaveIdem)) {
          dona = true;
          emAndamento.set(
            chaveIdem,
            new Promise<void>((r) => {
              concluir = r;
            }),
          );
        }
      }

      let res: NextResponse;
      try {
        res = await handler({ req, token, chaveIdempotencia: chave });

        if (chaveIdem && res.status < 400) {
          const corpo = await res.clone().json().catch(() => null);
          respostasIdempotentes.set(chaveIdem, {
            emMs: Date.now(),
            corpo,
            status: res.status,
          });
        }
      } finally {
        if (dona) {
          emAndamento.delete(chaveIdem as string);
          concluir();
        }
      }
      res.headers.set("x-ratelimit-remaining", String(limite.restante));
      return aplicarCors(req, res);
    } catch (e) {
      if (e instanceof ErroAntiFlood) {
        return aplicarCors(req, respostaErro("rate_limited", e.message, { anti_flood: e.feedback }));
      }
      if (e instanceof ErroApi) {
        return aplicarCors(req, respostaErro(e.codigo, e.message, e.detalhes));
      }
      const message = e instanceof Error ? e.message : "erro inesperado";
      return aplicarCors(req, respostaErro("internal", message));
    }
  };
}

/** Responde ao preflight do navegador. Sem CORS configurado, vira 204 sem headers. */
export function preflight(req: Request): NextResponse {
  return aplicarCors(req, new NextResponse(null, { status: 204 }));
}

/** Valida slug de chat — aceita também a chave composta `<linha>--<slug>`. */
export function slugValido(slug: string): boolean {
  // Começa com letra ou número: barra ".", ".." e afins; nomes de Object.prototype também não.
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(slug)) return false;
  const sep = slug.indexOf("--");
  if (sep <= 0) return !RESERVADOS.has(slug);
  // Chave composta: valida o prefixo da linha e o slug puro.
  const linha = slug.slice(0, sep);
  const puro = slug.slice(sep + 2);
  return (
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(linha) &&
    !linha.endsWith("-") &&
    slugValido(puro)
  );
}

/**
 * Separa a chave/slug do request e resolve a linha: o prefixo da chave
 * composta manda; sem prefixo vale o `?linha=` explícito (validado contra o
 * registro); sem nenhum dos dois, a padrão.
 */
export function resolverConversa(
  chaveOuSlug: string,
  linhaExplicita?: string | null,
): { linha: string; slug: string; chave: string } {
  const registro = registroDeLinhas();
  const { linha, slug } = separarChave(chaveOuSlug, registro);
  let alvo = linha;
  if (!chaveOuSlug.includes("--") && linhaExplicita) {
    try {
      alvo = linhaResolvida(linhaExplicita, registro).id;
    } catch {
      throw new ErroApi("invalid_request", `linha desconhecida: "${linhaExplicita}"`);
    }
  }
  // Recalcula a chave pela linha resolvida (padrão fica `<slug>`, demais `<linha>--<slug>`).
  const chave = alvo === idDaLinhaPadrao(registro) ? slug : `${alvo}--${slug}`;
  return { linha: alvo, slug, chave };
}

const RESERVADOS = new Set(['__proto__', 'constructor', 'prototype', 'hasOwnProperty', 'toString', 'valueOf']);

/**
 * Resolve a chave de um chat no jid usado para enviar. Aceita a chave
 * completa (`<linha>--<slug>`): grupo vem do groups.config DA LINHA (slug
 * estável por jid); DM é derivada do slug puro. Slug cru é a padrão, como hoje.
 */
export async function jidDoSlug(chaveOuSlug: string, linhaExplicita?: string | null): Promise<string | null> {
  const { linha, slug } = resolverConversa(chaveOuSlug, linhaExplicita);
  const dm = /^dm-(\d+)$/.exec(slug);
  if (dm?.[1]) {
    // Sidecar de contatos da linha decide entre telefone e LID (mesma regra do
    // MCP): `dm-<lid>` não pode virar `@s.whatsapp.net` por engano.
    const { sendableDmJid } = await import("@/lib/contacts");
    const { readContactSidecar } = await import("@/lib/contacts");
    const contatos = await readContactSidecar(linha).catch(() => null);
    if (contatos) {
      const jid = sendableDmJid(
        { names: contatos.names, ownIds: new Set(), teamIds: new Set(), phones: contatos.phones, lids: contatos.lids, hasSidecar: contatos.hasSidecar },
        dm[1],
      );
      if (jid) return jid;
    }
    return `${dm[1]}@s.whatsapp.net`;
  }
  const { readGroupsConfig } = await import("@/lib/config");
  const { slugify } = await import("@/lib/slug");
  const config = await readGroupsConfig(linha).catch(() => []);
  const achado = config.find((g) => (g.slug ?? slugify(g.name)) === slug);
  return achado?.id ?? null;
}

export async function corpoJson<T>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    throw new ErroApi("invalid_request", "corpo não é JSON válido");
  }
}
