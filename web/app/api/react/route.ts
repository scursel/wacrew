import { conflitoDeConta } from "@/lib/equipe/acesso";
import { acaoNoControle } from "@/lib/resposta-controle";
import { NextResponse } from "next/server";
import { jidConfereComChave } from "@/lib/equipe/destino";
import { urlDeControleDoPedido } from "@/lib/paths";

export const runtime = "nodejs";

interface Body {
  contaEsperada?: string;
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

  const conflito = await conflitoDeConta(body.contaEsperada);
  if (conflito) return conflito;
  let controle: string;
  try {
    controle = urlDeControleDoPedido(body.slug, body.linha);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  if (body.slug && !(await jidConfereComChave(body.slug, body.jid).catch(() => false))) {
    return NextResponse.json({ error: "o destino não bate com esta conversa — nada foi enviado" }, { status: 409 });
  }

  return acaoNoControle(controle, "react", {
    jid: body.jid, msgId: body.msgId, participant: body.participant, fromMe: body.fromMe, emoji: body.emoji,
  });
}
