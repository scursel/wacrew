import { NextResponse } from "next/server";
import { slugValido } from "@/lib/api-v1";
import { readGroupRecords } from "@/lib/data";
import { resolverIrmaosDmDe } from "@/lib/dm-conversa";
import { chaveDe, outraLinhaComDm } from "@/lib/linhas";
import { atendenteDoPedido, conflitoDeConta, ErroHttp, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { assinar, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { registrar } from "@/lib/equipe/atribuicoes";
import { motivoDeRecusa, recentesDaConta, registrosDaConversa } from "@/lib/equipe/envio";
import { contatosDeIdentidade, slugsExistentes } from "@/lib/equipe/identidade";
import { canonicoGlobal } from "@/lib/equipe/quem";
import { DATA_DIR, controlUrlDaLinha, linhaResolvida, registroDeLinhas } from "@/lib/paths";
import {
  confirmarEnvio,
  extrasAntiFlood,
  falhaDoControle,
  inicioDaRepeticao,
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
    const semAcesso = existentes.has(chave)
      ? !a.chats.has(chave)
      : irmaosExistentes.length > 0 && !irmaosExistentes.some((ch) => a.chats.has(ch));
    const pedido = { jid, usuario: a.usuario.login, versaoContato: a.usuario.versao, idempotencia };

    const concluir = async (dados: Record<string, unknown>) => {
      const canonico = (await canonicoGlobal())(chave);
      const atribuicao = await registrar(canonico, {
        tipo: "assumir", por: a.usuario.login, ...inicioDaRepeticao(dados),
        ...(semAcesso ? { soSeNova: true } : {}),
      }).catch(() => null);
      if (semAcesso && atribuicao?.responsavel !== a.usuario.login) throw new ErroHttp(404, "não encontrado");
      const outra = outraLinhaComDm(digits, linhaId, registro, DATA_DIR);
      return NextResponse.json({
        ok: true,
        ...(dados.duplicado === true ? { duplicado: true } : {}),
        slug: canonico,
        linha: linhaId,
        ...(outra ? { avisoOutraLinha: chaveDe(outra.linha, outra.slug, registro) } : {}),
      });
    };

    // A pasta pode nascer antes da atribuição. Sem acesso só se consulta o recibo
    // deste primeiro contato, sem ler o histórico nem fazer um novo envio.
    if (semAcesso) {
      const recibo = await confirmarEnvio(controle, { ...pedido, rota: "/send" });
      if (!recibo) throw new ErroHttp(404, "não encontrado");
      return await concluir(recibo);
    }

    const registros = await registrosDaConversa(await irmaosLiberados(a, chave), readGroupRecords);
    const recusa = motivoDeRecusa(texto, recentesDaConta(registros, Date.now()));
    if (recusa) {
      const recibo = await confirmarEnvio(controle, { ...pedido, rota: "/send" });
      if (!recibo) return NextResponse.json({ error: recusa }, { status: 422 });
      return await concluir(recibo);
    }

    const usarAssinatura = await deveAssinar(a.usuario.login);
    const textFinal = usarAssinatura ? assinar(texto, await nomeDeQuemEnvia(a.usuario.login)) : texto;

    let sendRes: Response | null = null;
    let erroTransporte: unknown;
    try {
      sendRes = await fetch(`${controle}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...pedido, text: textFinal, slug, ator: "painel" }),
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
    return await concluir(sendData);
  } catch (e) {
    return respostaDeErro(e);
  }
}
