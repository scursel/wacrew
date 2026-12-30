import { NextResponse } from "next/server";
import { jidConfereComChave } from "@/lib/equipe/destino";
import { urlDeControleDoPedido } from "@/lib/paths";
import {
  falhaDoControle,
  lerJsonControle,
  MSG_REACAO_INCERTA,
  MSG_REACAO_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

interface Body {
  jid?: string;
  msgId?: string;
  participant?: string;
  fromMe?: boolean;
  emoji?: string;
  /** Chave/slug da conversa (multi-linha): define a linha no servidor. */
  slug?: string;
  linha?: string;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  if (!body.jid || !body.msgId || typeof body.emoji !== "string") {
    return NextResponse.json({ error: "jid, msgId e emoji são obrigatórios" }, { status: 400 });
  }

  let controle: string;
  try {
    controle = urlDeControleDoPedido(body.slug, body.linha);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  if (body.slug && !(await jidConfereComChave(body.slug, body.jid).catch(() => false))) {
    return NextResponse.json({ error: "o destino não bate com esta conversa — nada foi enviado" }, { status: 409 });
  }

  let res: Response | null = null;
  let erroTransporte: unknown;
  try {
    res = await fetch(`${controle}/react`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    erroTransporte = e;
  }
  if (!res) {
    return falhaDoControle({
      status: 0,
      data: null,
      erroTransporte,
      incerta: MSG_REACAO_INCERTA,
      semConexao: MSG_REACAO_SEM_CONEXAO,
    });
  }
  const data = await lerJsonControle(res);
  if (!res.ok || !data || data.ok !== true) {
    return falhaDoControle({
      status: res.status,
      data,
      incerta: MSG_REACAO_INCERTA,
      semConexao: MSG_REACAO_SEM_CONEXAO,
    });
  }
  return NextResponse.json({ ok: true });
}
