import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { readGroupRecords } from "@/lib/data";
import { atendenteDoPedido, conflitoDeConta, exigirChat, irmaosLiberados, respostaDeErro } from "@/lib/equipe/acesso";
import { assinar, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { destinoDaChave } from "@/lib/equipe/destino";
import { motivoDeRecusa, recentesDaConta, registrosDaConversa } from "@/lib/equipe/envio";
import { registrarResposta } from "@/lib/equipe/quem";
import { mimeDoNome, nomeSeguro } from "@/lib/nome-arquivo";
import { urlDeControleDoPedido } from "@/lib/paths";
import {
  confirmarEnvio,
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_MIDIA_INCERTA,
  MSG_MIDIA_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

const TETO_BYTES = 64 * 1024 * 1024;
const KINDS = new Set(["image", "document", "audio", "video"]);

export async function POST(req: Request) {
  let abs: string | null = null;
  try {
    const a = await atendenteDoPedido();
    const form = await req.formData().catch(() => null);
    if (!form) return NextResponse.json({ error: "esperado multipart/form-data" }, { status: 400 });
    const conflito = await conflitoDeConta(form.get("contaEsperada"), a.usuario);
    if (conflito) return conflito;
    const idempotencia = form.get("idempotencia");
    const slug = String(form.get("slug") ?? "");
    exigirChat(a, slug);
    const kind = String(form.get("kind") ?? "");
    const file = form.get("file");
    const quotedId = form.get("quotedId");
    const caption = typeof form.get("caption") === "string" ? String(form.get("caption")).trim() : "";
    if (!KINDS.has(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });
    if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "arquivo ausente" }, { status: 400 });
    if (file.size > TETO_BYTES) return NextResponse.json({ error: "arquivo maior que 64 MB" }, { status: 413 });
    const jid = await destinoDaChave(slug);
    if (!jid) return NextResponse.json({ error: "não achei o destino deste chat" }, { status: 409 });
    if (caption) {
      const registros = await registrosDaConversa(await irmaosLiberados(a, slug), readGroupRecords);
      const recusa = motivoDeRecusa(caption, recentesDaConta(registros, Date.now()));
      if (recusa) {
        const confirmacao = await confirmarEnvio(urlDeControleDoPedido(slug), {
          rota: "/send-media", jid, usuario: a.usuario.login, idempotencia,
        });
        if (!confirmacao) return NextResponse.json({ error: recusa }, { status: 422 });
        await registrarResposta(slug, a.usuario.login, confirmacao);
        return NextResponse.json({ ok: true, duplicado: true });
      }
    }
    const dir = join(tmpdir(), "wa-outbox");
    await mkdir(dir, { recursive: true });
    const fileName = nomeSeguro(file.name, `arquivo-${randomUUID()}`);
    abs = join(dir, randomUUID());
    await writeFile(abs, Buffer.from(await file.arrayBuffer()));
    // A revisão rodou na legenda crua; sem legenda, a assinatura vira a legenda.
    const legenda = (await deveAssinar(a.usuario.login))
      ? assinar(caption, await nomeDeQuemEnvia(a.usuario.login))
      : caption;
    let res: Response | null = null;
    let erroTransporte: unknown;
    try {
      res = await fetch(`${urlDeControleDoPedido(slug)}/send-media`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jid, kind, path: abs,
          caption: legenda,
          fileName: kind === "document" ? fileName : undefined,
          mimetype: file.type || mimeDoNome(fileName),
          ...(typeof quotedId === "string" && quotedId ? { quotedId } : {}),
          ...(typeof idempotencia === "string" && idempotencia ? { idempotencia } : {}),
          ator: "painel", usuario: a.usuario.login,
        }),
        // Vídeo grande demora no /send-media; 60s evita abortar e duplicar no reenvio.
        signal: AbortSignal.timeout(60_000),
      });
    } catch (e) {
      erroTransporte = e;
    }
    if (!res) {
      return falhaDoControle({
        status: 0,
        data: null,
        erroTransporte,
        incerta: MSG_MIDIA_INCERTA,
        semConexao: MSG_MIDIA_SEM_CONEXAO,
      });
    }
    const data = await lerJsonControle(res);
    if (!res.ok || !data || data.ok !== true) {
      return falhaDoControle({
        status: res.status,
        data,
        incerta: MSG_MIDIA_INCERTA,
        semConexao: MSG_MIDIA_SEM_CONEXAO,
        extras: extrasAntiFlood,
      });
    }
    await registrarResposta(slug, a.usuario.login, data);
    if (data.duplicado === true) return NextResponse.json({ ok: true, duplicado: true });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return respostaDeErro(e);
  } finally {
    if (abs) await unlink(abs).catch(() => {});
  }
}
