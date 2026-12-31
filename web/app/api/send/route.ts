import { cookies } from "next/headers";
import { conflitoDeConta } from "@/lib/equipe/acesso";
import { NextResponse } from "next/server";
import { carimboDoPainel, credenciaisDoDono, SESSION_COOKIE } from "@/lib/equipe/autenticar";
import { assinar, assinarBaloes, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { chaveDeSessao } from "@/lib/equipe/sessao";
import { DONO } from "@/lib/equipe/atribuicoes";
import { jidConfereComChave } from "@/lib/equipe/destino";
import { registrarResposta } from "@/lib/equipe/quem";
import { linhaIdDoPedido, slugPuroDoPedido, urlDeControleDoPedido } from "@/lib/paths";
import {
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_ENVIO_INCERTO,
  MSG_ENVIO_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

interface Body {
  jid?: string;
  text?: string;
  mentions?: string[];
  humano?: boolean;
  slug?: string;
  typos?: boolean;
  umBalao?: boolean;
  /** Balões explícitos (um item = um balão); `text` vira opcional. */
  baloes?: string[];
  urgencia?: "agora" | "normal" | "calma";
  citar?: string;
  /** true = segura até a entrega terminar (formato v1); default = 202 com ticket. */
  aguardar?: boolean;
  contaEsperada?: string;
  idempotencia?: string;
  decorrido_s?: number;
  latenciaMaxima_s?: number;
  tempoHumano_s?: number;
}

export async function POST(req: Request) {
  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const baloes = Array.isArray(body.baloes)
    ? body.baloes.filter((b): b is string => typeof b === "string" && b.trim() !== "")
    : [];
  const text = body.text?.trim() || baloes.join("\n\n");
  if (!body.jid || !text) {
    return NextResponse.json({ error: "jid e text (ou baloes) são obrigatórios" }, { status: 400 });
  }

  const conflito = await conflitoDeConta(body.contaEsperada);
  if (conflito) return conflito;
  // Envio direto do dono pelo painel (cookie, sem Basic) sai carimbado: o
  // plantão mostra e a fila do agente se interrompe, como resposta manual.
  const meta =
    body.humano === true
      ? undefined
      : await carimboDoPainel(
          (await cookies()).get(SESSION_COOKIE)?.value,
          req.headers.get("authorization"),
          credenciaisDoDono(),
          chaveDeSessao(),
        );

  // Multi-linha (fatia 3): a linha sai da CHAVE no servidor (o slug do
  // composer pode ser `oficina--dm-...`); sem chave, linha padrão como hoje.
  // Com chave, o jid é conferido contra a conversa AQUELA linha — trocar de
  // linha numa conversa existente é impossível por construção.
  const chave = typeof body.slug === "string" && body.slug ? body.slug : undefined;
  const linhaId = linhaIdDoPedido(chave);
  if (chave && !(await jidConfereComChave(chave, body.jid).catch(() => false))) {
    return NextResponse.json({ error: "o destino não bate com esta conversa — nada foi enviado" }, { status: 409 });
  }
  const controle = urlDeControleDoPedido(chave);

  let res: Response | null = null;
  let erroTransporte: unknown;
  try {
    // A assinatura é só de quem manda pelo painel com assinatura ativa e departamento;
    // Basic (MCP/plantão/sync) e `humano: true` não têm `meta` e saem sem assinatura.
    const nome = meta && (await deveAssinar(meta.usuario)) ? await nomeDeQuemEnvia(meta.usuario) : null;
    const baloesEnviados = nome ? assinarBaloes(baloes, nome) : baloes;
    const textoEnviado = nome ? assinar(text, nome) : text;
    res = await fetch(`${controle}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jid: body.jid,
        text: textoEnviado,
        humano: body.humano === true,
        // O coletor da linha enxerga só o slug puro dela (o DATA_DIR é dele).
        slug: chave ? slugPuroDoPedido(chave) : body.slug,
        typos: body.typos === true,
        umBalao: body.umBalao === true,
        ...(baloesEnviados.length ? { baloes: baloesEnviados } : {}),
        ...(Array.isArray(body.mentions) && body.mentions.length ? { mentions: body.mentions } : {}),
        ...(body.urgencia ? { urgencia: body.urgencia } : {}),
        ...(body.citar ? { citar: body.citar } : {}),
        ...(body.aguardar === true ? { aguardar: true } : {}),
        ...(typeof body.idempotencia === "string" && body.idempotencia ? { idempotencia: body.idempotencia } : {}),
        ...(typeof body.decorrido_s === "number" ? { decorrido_s: body.decorrido_s } : {}),
        ...(typeof body.latenciaMaxima_s === "number" ? { latenciaMaxima_s: body.latenciaMaxima_s } : {}),
        ...(typeof body.tempoHumano_s === "number" ? { tempoHumano_s: body.tempoHumano_s } : {}),
        ...(meta ?? {}),
      }),
      // Cliente que desconecta (Esc no agente) derruba esta chamada, e o control
      // server cancela a entrega entre passos.
      signal: req.signal,
    });
  } catch (err) {
    if (req.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
      return NextResponse.json({ ok: false, cancelado: true }, { status: 499 });
    }
    erroTransporte = err;
  }
  if (!res) {
    // Só a conexão recusada garante que nada saiu; queda no meio do pedido fica em dúvida.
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
  if (data.duplicado !== true && meta && typeof body.slug === "string" && body.slug) await registrarResposta(body.slug, meta.usuario === credenciaisDoDono()?.user ? DONO : meta.usuario);
  // 202 = ticket agendado (entrega humanizada assíncrona); 200 = síncrono/aguardar.
  return NextResponse.json({ ...data, linha: linhaId }, { status: res.status });
}
