import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { readGroupRecords } from "@/lib/data";
import { resolverIrmaosDmDe } from "@/lib/dm-conversa";
import { chaveDe, outraLinhaComDm } from "@/lib/linhas";
import { atendenteDoPedido, conflitoDeConta, ErroHttp, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { assinar, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { registrar } from "@/lib/equipe/atribuicoes";
import { motivoDeRecusa, recentesDaConta, registrosDaConversa } from "@/lib/equipe/envio";
import { contatosDeIdentidade, slugsExistentes } from "@/lib/equipe/identidade";
import { canonicoGlobal } from "@/lib/equipe/quem";
import { DATA_DIR, controlUrlDaLinha, linhaResolvida, registroDeLinhas } from "@/lib/paths";
import {
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_ENVIO_INCERTO,
  MSG_ENVIO_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    const a = await atendenteDoPedido();
    const body = (await req.json().catch(() => null)) as {
      numero?: unknown; texto?: unknown; linha?: unknown; contaEsperada?: unknown; idempotencia?: unknown;
    } | null;
    const conflito = await conflitoDeConta(body?.contaEsperada, a.usuario);
    if (conflito) return conflito;
    const idempotencia = typeof body?.idempotencia === "string" ? body.idempotencia : undefined;
    const digits = typeof body?.numero === "string" ? body.numero.replace(/\D/g, "") : "";
    const texto = typeof body?.texto === "string" ? body.texto.trim() : "";
    if (!digits || digits.length < 8) throw new ErroHttp(400, "informe o número com DDI");
    if (!texto) throw new ErroHttp(400, "informe a mensagem inicial");

    // Multi-linha (fatia 3): a linha é validada contra o registro (default:
    // padrão, como hoje) e check-number/envio saem SOMENTE pela porta dela.
    const registro = registroDeLinhas();
    let linhaId: string;
    try {
      linhaId = linhaResolvida(typeof body?.linha === "string" && body.linha ? body.linha : undefined, registro).id;
    } catch {
      throw new ErroHttp(400, "linha desconhecida");
    }
    const controle = controlUrlDaLinha(linhaId, registro);

    const checkRes = await fetch(`${controle}/check-number`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ number: digits }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => null);
    if (!checkRes) return NextResponse.json({ error: "O WhatsApp está desconectado." }, { status: 502 });
    const check = (await checkRes.json().catch(() => ({}))) as { exists?: boolean; jid?: string | null; error?: string };
    if (!checkRes.ok) return NextResponse.json({ error: check.error ?? "falha ao validar número" }, { status: checkRes.status || 502 });
    if (!check.exists || !check.jid) throw new ErroHttp(400, "Este número não está cadastrado no WhatsApp.");

    const jid = check.jid;
    const slug = `dm-${jid.split("@")[0]}`;
    if (!slugValido(slug)) throw new ErroHttp(400, "slug inválido");

    const chave = chaveDe(linhaId, slug, registro);
    const [existentes, contatos] = await Promise.all([slugsExistentes(), contatosDeIdentidade()]);
    const irmaosExistentes = resolverIrmaosDmDe(chave, contatos, existentes).irmaos.filter((ch) => existentes.has(ch));
    if (irmaosExistentes.length > 0) {
      if (existentes.has(chave)) exigirChat(a, chave);
      else if (!irmaosExistentes.some((ch) => a.chats.has(ch))) throw new ErroHttp(404, "não encontrado");
    }

    const registros = await registrosDaConversa(await irmaosLiberados(a, chave), readGroupRecords);
    const recusa = motivoDeRecusa(texto, recentesDaConta(registros, Date.now()));
    if (recusa) return NextResponse.json({ error: recusa }, { status: 422 });

    const usarAssinatura = await deveAssinar(a.usuario.login);
    const textFinal = usarAssinatura ? assinar(texto, await nomeDeQuemEnvia(a.usuario.login)) : texto;

    let sendRes: Response | null = null;
    let erroTransporte: unknown;
    try {
      sendRes = await fetch(`${controle}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jid, text: textFinal, slug, ator: "painel", usuario: a.usuario.login, idempotencia }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (e) {
      erroTransporte = e;
    }
    if (!sendRes) {
      return falhaDoControle({
        status: 0,
        data: null,
        erroTransporte,
        incerta: MSG_ENVIO_INCERTO,
        semConexao: MSG_ENVIO_SEM_CONEXAO,
      });
    }
    const sendData = await lerJsonControle(sendRes);
    if (!sendRes.ok || !sendData || sendData.ok !== true) {
      return falhaDoControle({
        status: sendRes.status,
        data: sendData,
        incerta: MSG_ENVIO_INCERTO,
        semConexao: MSG_ENVIO_SEM_CONEXAO,
        extras: extrasAntiFlood,
      });
    }
    // A atribuição mora no slug canônico (como nas outras rotas da equipe): o slug cru
    // derivado do jid pode ser o lado LID de uma DM partida já conhecida pelo telefone.
    if (sendData.duplicado !== true) {
      await registrar((await canonicoGlobal())(chave), { tipo: "assumir", por: a.usuario.login }).catch(() => {});
    }
    const outra = outraLinhaComDm(digits, linhaId, registro, DATA_DIR);
    return NextResponse.json({
      ok: true,
      ...(sendData.duplicado === true ? { duplicado: true } : {}),
      slug,
      linha: linhaId,
      ...(outra ? { avisoOutraLinha: chaveDe(outra.linha, outra.slug, registro) } : {}),
    });
  } catch (e) {
    return respostaDeErro(e);
  }
}
