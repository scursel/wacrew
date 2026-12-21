import { NextResponse } from "next/server";
import { configPublica, type FuncaoIA, FUNCOES_IA, lerConfigIA, mesmaOrigem, salvarConfigIA } from "@/lib/ia/config";
import { invalidarCacheModelos9router, listarModelos9router } from "@/lib/ia/provedor";
import { validarUrl9router } from "@/lib/ia/url";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Config da tela "Modelos de IA". A chave do 9router nunca sai daqui: o GET devolve
 * só `temChave`/`chaveFinal`. Com `?soConfig=1`, responde imediatamente sem consultar
 * o 9router (evita travar a tela se o 9router estiver lento).
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const soConfig = url.searchParams.get("soConfig") === "1";
  const atualizar = url.searchParams.get("atualizar") === "1";
  const cfg = await lerConfigIA();
  const pub = configPublica(cfg);
  const orcamentoVisaoAtivo = process.env.WAC_ORCAMENTO_VISAO === "1";
  if (soConfig || !pub.temChave) return NextResponse.json({ ...pub, orcamentoVisaoAtivo, combos: [], fala: [] });
  try {
    const { combos, fala } = await listarModelos9router({
      baseUrl: cfg.baseUrl,
      chave: cfg.chave,
      ignorarCache: atualizar,
    });
    return NextResponse.json({ ...pub, orcamentoVisaoAtivo, combos, fala });
  } catch (err) {
    const erroLista = err instanceof Error ? err.message : "falha ao listar os modelos do 9router";
    return NextResponse.json({ ...pub, orcamentoVisaoAtivo, combos: [], fala: [], erroLista });
  }
}

interface ModelosPost {
  baseUrl?: unknown;
  chave?: unknown;
  funcoes?: unknown;
}

/** Valida só o que o plano manda: URL http(s) e funções conhecidas com id texto. */
function lerCorpo(body: ModelosPost): { erro: string } | { baseUrl?: string; chave?: string; funcoes?: Partial<Record<FuncaoIA, string | null>> } {
  const out: { baseUrl?: string; chave?: string; funcoes?: Partial<Record<FuncaoIA, string | null>> } = {};
  if (body.baseUrl !== undefined) {
    if (typeof body.baseUrl !== "string" || !/^https?:\/\/\S+$/i.test(body.baseUrl.trim())) {
      return { erro: "baseUrl precisa ser uma URL http(s)" };
    }
    try {
      validarUrl9router(body.baseUrl);
    } catch (e) {
      return { erro: e instanceof Error ? e.message : "baseUrl inválida" };
    }
    out.baseUrl = body.baseUrl;
  }
  if (body.chave !== undefined) {
    if (typeof body.chave !== "string") return { erro: "chave precisa ser texto" };
    out.chave = body.chave;
  }
  if (body.funcoes !== undefined) {
    if (!body.funcoes || typeof body.funcoes !== "object" || Array.isArray(body.funcoes)) {
      return { erro: '"funcoes" precisa ser um objeto' };
    }
    const funcoes: Partial<Record<FuncaoIA, string | null>> = {};
    for (const [k, v] of Object.entries(body.funcoes as Record<string, unknown>)) {
      if (!(FUNCOES_IA as string[]).includes(k)) return { erro: `função desconhecida: ${k}` };
      if (v !== null && typeof v !== "string") return { erro: `modelo de ${k} precisa ser texto ou null` };
      funcoes[k as FuncaoIA] = v;
    }
    out.funcoes = funcoes;
  }
  return out;
}

export async function POST(req: Request) {
  let body: ModelosPost;
  try {
    body = (await req.json()) as ModelosPost;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }
  const parsed = lerCorpo(body ?? {});
  if ("erro" in parsed) return NextResponse.json({ error: parsed.erro }, { status: 400 });
  // A chave salva é do servidor salvo: trocar de servidor sem mandar chave seria
  // usá-la (listar, testar, chamar) num host que ninguém autorizou. Pede a nova.
  if (parsed.baseUrl !== undefined && parsed.chave === undefined) {
    const atual = await lerConfigIA();
    if (atual.chave && !mesmaOrigem(atual.baseUrl, parsed.baseUrl)) {
      return NextResponse.json(
        {
          error: "a URL aponta para outro servidor: informe a chave do 9router desse servidor para salvar",
          exigeChave: true,
        },
        { status: 409 },
      );
    }
  }
  const salvo = await salvarConfigIA(parsed);
  invalidarCacheModelos9router();
  return NextResponse.json(configPublica(salvo));
}
