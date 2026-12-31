import { NextResponse } from "next/server";
import { readGroupRecords } from "@/lib/data";
import { atendenteDoPedido, conflitoDeConta, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { assinar, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { destinoDaChave } from "@/lib/equipe/destino";
import { motivoDeRecusa, recentesDaConta, registrosDaConversa } from "@/lib/equipe/envio";
import { registrarResposta } from "@/lib/equipe/quem";
import { slugPuroDoPedido, urlDeControleDoPedido } from "@/lib/paths";
import {
  confirmarEnvio,
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_ENVIO_INCERTO,
  MSG_ENVIO_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

/** Texto do atendente: sai na hora, como o operador, carimbado com o login. */
export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => ({}))) as {
      slug?: string;
      texto?: string;
      mentions?: string[];
      citar?: string;
      contaEsperada?: string;
      idempotencia?: string;
    };
    const conflito = await conflitoDeConta(body.contaEsperada, a.usuario);
    if (conflito) return conflito;
    const slug = typeof body.slug === "string" ? body.slug : "";
    exigirChat(a, slug);
    if (typeof body.texto !== "string") return NextResponse.json({ error: "texto inválido" }, { status: 400 });
    const texto = body.texto.trim();
    if (!texto) return NextResponse.json({ error: "texto vazio" }, { status: 400 });
    const jid = await destinoDaChave(slug);
    if (!jid) return NextResponse.json({ error: "não achei o destino deste chat" }, { status: 409 });
    const registros = await registrosDaConversa(await irmaosLiberados(a, slug), readGroupRecords);
    const recusa = motivoDeRecusa(texto, recentesDaConta(registros, Date.now()));
    if (recusa) {
      const confirmacao = await confirmarEnvio(urlDeControleDoPedido(slug), {
        rota: "/send", jid, usuario: a.usuario.login, idempotencia: body.idempotencia,
      });
      if (!confirmacao) return NextResponse.json({ error: recusa }, { status: 422 });
      await registrarResposta(slug, a.usuario.login, confirmacao);
      return NextResponse.json({ ok: true, duplicado: true });
    }
    // A revisão rodou no texto cru; a assinatura entra depois, no primeiro balão.
    const assinado = (await deveAssinar(a.usuario.login))
      ? assinar(texto, await nomeDeQuemEnvia(a.usuario.login))
      : texto;
    let res: Response | null = null;
    let erroTransporte: unknown;
    try {
      res = await fetch(`${urlDeControleDoPedido(slug)}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jid,
          text: assinado,
          // O coletor da linha enxerga só o slug puro da pasta dele.
          slug: slugPuroDoPedido(slug),
          ator: "painel",
          usuario: a.usuario.login,
          ...(Array.isArray(body.mentions) && body.mentions.length ? { mentions: body.mentions } : {}),
          ...(typeof body.citar === "string" && body.citar ? { citar: body.citar } : {}),
          ...(typeof body.idempotencia === "string" && body.idempotencia ? { idempotencia: body.idempotencia } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      erroTransporte = e;
    }
    if (!res) {
      return falhaDoControle({
        status: 0,
        data: null,
        erroTransporte,
        incerta: MSG_ENVIO_INCERTO,
        semConexao: MSG_ENVIO_SEM_CONEXAO,
      });
    }
    const data = await lerJsonControle(res);
    if (!res.ok || !data || data.ok !== true) {
      return falhaDoControle({
        status: res.status,
        data,
        incerta: MSG_ENVIO_INCERTO,
        semConexao: MSG_ENVIO_SEM_CONEXAO,
        extras: extrasAntiFlood,
      });
    }
    await registrarResposta(slug, a.usuario.login, data);
    if (data.duplicado === true) return NextResponse.json({ ok: true, duplicado: true });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaDeErro(e);
  }
}
