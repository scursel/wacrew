import { NextResponse } from "next/server";
import { igualSeguro } from "@/lib/equipe/autenticar";
import { controlUrlDaLinha, linhaIdDoPedido, slugPuroDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

/**
 * Proxy autenticado por Bearer token para a API de controle (127.0.0.1:4310),
 * pensado pra integrações externas (ex.: Radar) na nuvem — onde só o painel
 * tem porta pública. Exige CONTROL_TOKEN definido; sem a env, a rota nega tudo
 * (fail closed). O Basic Auth do painel não se aplica aqui (ver web/proxy.ts);
 * a autenticação desta rota é exclusivamente o Bearer.
 *
 * Só repassa rotas de leitura/envio simples. `send-media-url` baixa a mídia de
 * uma URL (o `/send-media` cru, que aceita path de arquivo local, NÃO é exposto).
 * `messages/<slug>` lê uma conversa (prefixo, o slug é o último segmento).
 * `send` com `humano: true` responde 202 com um ticket (a entrega sai depois,
 * com latência humana); `entregas[/<ticket>]` consulta e `cancelar-envio`
 * cancela por jid ou ticket.
 */
const ALLOWED = new Set([
  "health",
  "check-number",
  "send",
  "send-media-url",
  "react",
  "edit",
  "entregas",
  "cancelar-envio",
]);

async function proxy(req: Request, path: string[]): Promise<NextResponse> {
  const token = process.env.CONTROL_TOKEN;
  if (!token) {
    return NextResponse.json(
      { error: "CONTROL_TOKEN não configurado no servidor" },
      { status: 503 },
    );
  }
  if (!igualSeguro(req.headers.get("authorization") ?? "", `Bearer ${token}`)) {
    return NextResponse.json({ error: "não autorizado" }, { status: 401 });
  }
  const route = path.join("/");
  // Rejeita travessia: um segmento ".." resolveria pra fora da allowlist quando a
  // URL é normalizada (ex.: messages/../send-media → /send-media, que expõe path local).
  if (path.some((seg) => seg === "." || seg === "..")) {
    return NextResponse.json({ error: "rota inválida" }, { status: 400 });
  }
  const isMessages = route.startsWith("messages/") && path.length === 2;
  const isEntrega = route.startsWith("entregas/") && path.length === 2;
  if (!ALLOWED.has(route) && !isMessages && !isEntrega) {
    return NextResponse.json({ error: "rota não permitida" }, { status: 404 });
  }

  // Multi-linha (fatia 3): `?linha=` validado; `messages/<chave>` resolve da
  // chave; no corpo, um `slug` com chave define a linha e é repassado puro
  // (o coletor só conhece o slug da pasta dele). O restante da querystring
  // (ex.: ?jid=) segue para o coletor como antes.
  const params = new URL(req.url).searchParams;
  const linhaParam = params.get("linha");
  const resto = new URLSearchParams(params);
  resto.delete("linha");
  const search = resto.toString();
  // Mesmo teto do coletor (readJson dele): barra antes de ler o corpo inteiro
  // para a memória do painel — o coletor responderia 413 de qualquer forma.
  const tamDeclarado = Number(req.headers.get("content-length") ?? "");
  if (Number.isFinite(tamDeclarado) && tamDeclarado > 1_000_000) {
    return NextResponse.json({ error: "payload muito grande" }, { status: 413 });
  }
  let linhaId: string;
  let corpo = req.method === "GET" ? undefined : await req.text();
  if (corpo !== undefined && Buffer.byteLength(corpo) > 1_000_000) {
    return NextResponse.json({ error: "payload muito grande" }, { status: 413 });
  }
  let upstreamRoute = route;
  try {
    linhaId = linhaIdDoPedido(
      isMessages ? decodeURIComponent(path[1] ?? "") : undefined,
      linhaParam,
    );
    // F13: messages/<chave composta> é reescrito para o slug puro — o coletor
    // lê a pasta dele; com a chave, a leitura vinha vazia.
    if (isMessages) {
      upstreamRoute = `messages/${encodeURIComponent(slugPuroDoPedido(decodeURIComponent(path[1] ?? "")))}`;
    }
    if (corpo) {
      try {
        const parsed = JSON.parse(corpo) as Record<string, unknown>;
        if (typeof parsed.slug === "string" && parsed.slug) {
          linhaId = linhaIdDoPedido(parsed.slug, linhaParam);
          parsed.slug = slugPuroDoPedido(parsed.slug);
          corpo = JSON.stringify(parsed);
        }
      } catch {
        /* corpo não-JSON: segue cru, como hoje */
      }
    }
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }

  // `aguardar: true` segura a conexão até o envio (latência humana: minutos).
  // O timeout curto só vale para as demais chamadas.
  let aguardar = false;
  if (corpo) {
    try {
      const parsed = JSON.parse(corpo) as Record<string, unknown>;
      aguardar = parsed.aguardar === true;
    } catch {
      /* corpo não-JSON: trata como chamada curta */
    }
  }
  const timeoutMs = aguardar ? 15 * 60_000 : 15_000;
  const auth = req.headers.get("authorization");
  let upstream: Response;
  try {
    upstream = await fetch(`${controlUrlDaLinha(linhaId)}/${upstreamRoute}${search ? `?${search}` : ""}`, {
      method: req.method,
      headers: {
        "content-type": "application/json",
        ...(auth ? { authorization: auth } : {}),
      },
      body: corpo,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return NextResponse.json({ error: "collector unreachable" }, { status: 502 });
  }
  const body = (await upstream.json().catch(() => ({ error: "resposta inválida" }))) as unknown;
  return NextResponse.json(body, { status: upstream.status });
}

export async function GET(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await ctx.params).path);
}

export async function POST(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  return proxy(req, (await ctx.params).path);
}
