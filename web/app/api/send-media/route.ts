import { randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cookies } from "next/headers";
import { conflitoDeConta } from "@/lib/equipe/acesso";
import { NextResponse } from "next/server";
import { carimboDoPainel, credenciaisDoDono, SESSION_COOKIE } from "@/lib/equipe/autenticar";
import { assinar, deveAssinar, nomeDeQuemEnvia } from "@/lib/equipe/assinatura";
import { chaveDeSessao } from "@/lib/equipe/sessao";
import { DONO } from "@/lib/equipe/atribuicoes";
import { jidConfereComChave } from "@/lib/equipe/destino";
import { registrarResposta } from "@/lib/equipe/quem";
import { mimeDoNome, nomeSeguro } from "@/lib/nome-arquivo";
import { urlDeControleDoPedido } from "@/lib/paths";
import {
  extrasAntiFlood,
  falhaDoControle,
  lerJsonControle,
  MSG_MIDIA_INCERTA,
  MSG_MIDIA_SEM_CONEXAO,
} from "@/lib/resposta-controle";

export const runtime = "nodejs";

const KINDS = new Set(["image", "document", "audio", "video"]);
/** Mesmo teto da área de atendimento (o proxy aceita corpo até 70 MB). */
const TETO_BYTES = 64 * 1024 * 1024;

/**
 * Recebe um arquivo (multipart) do painel, grava num temp e manda pro coletor
 * via /send-media (que envia pelo WhatsApp). O coletor re-salva a própria mídia
 * em data/<grupo>/, então o temp é apagado depois do envio, deu certo ou não.
 */
export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "esperado multipart/form-data" }, { status: 400 });
  }

  const jid = form.get("jid");
  const kind = form.get("kind");
  const caption = form.get("caption");
  const file = form.get("file");
  const slug = form.get("slug");
  const linhaForm = form.get("linha");
  const quotedId = form.get("quotedId");
  const idempotencia = form.get("idempotencia");

  if (typeof jid !== "string" || !jid) {
    return NextResponse.json({ error: "jid é obrigatório" }, { status: 400 });
  }
  if (typeof kind !== "string" || !KINDS.has(kind)) {
    return NextResponse.json({ error: "kind inválido" }, { status: 400 });
  }
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json({ error: "arquivo ausente" }, { status: 400 });
  }
  if (file.size > TETO_BYTES) {
    return NextResponse.json({ error: "arquivo maior que 64 MB" }, { status: 413 });
  }
  const conflito = await conflitoDeConta(form.get("contaEsperada"));
  if (conflito) return conflito;
  // Envio do dono pelo painel (cookie, sem Basic) sai carimbado, como no /api/send.
  const meta = await carimboDoPainel(
    (await cookies()).get(SESSION_COOKIE)?.value,
    req.headers.get("authorization"),
    credenciaisDoDono(),
    chaveDeSessao(),
  );

  // Multi-linha (fatia 3): linha da chave no servidor + conferência do jid,
  // antes de gravar o arquivo temporário.
  let controle: string;
  try {
    controle = urlDeControleDoPedido(typeof slug === "string" ? slug : null, typeof linhaForm === "string" ? linhaForm : null);
  } catch {
    return NextResponse.json({ error: "linha desconhecida" }, { status: 400 });
  }
  if (typeof slug === "string" && slug && !(await jidConfereComChave(slug, jid).catch(() => false))) {
    return NextResponse.json({ error: "o destino não bate com esta conversa — nada foi enviado" }, { status: 409 });
  }

  const dir = join(tmpdir(), "wa-outbox");
  await mkdir(dir, { recursive: true });
  const fileName = nomeSeguro(file.name, `arquivo-${randomUUID()}`);
  const abs = join(dir, randomUUID());
  await writeFile(abs, Buffer.from(await file.arrayBuffer()));

  // Só assina se quem envia pelo painel tem departamento e assinatura ligada.
  const legenda =
    typeof caption === "string" && caption.trim() ? caption.trim() : "";
  const legendaEnviada =
    meta && (await deveAssinar(meta.usuario)) ? assinar(legenda, await nomeDeQuemEnvia(meta.usuario)) : legenda;

  let res: Response | null = null;
  let erroTransporte: unknown;
  try {
    res = await fetch(`${controle}/send-media`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jid,
        kind,
        path: abs,
        caption: legendaEnviada || undefined,
        fileName: kind === "document" ? fileName : undefined,
        mimetype: file.type || mimeDoNome(fileName),
        ...(typeof quotedId === "string" && quotedId ? { quotedId } : {}),
        ...(typeof idempotencia === "string" && idempotencia ? { idempotencia } : {}),
        ...(meta ?? {}),
      }),
      // Vídeo grande demora no /send-media; 60s evita abortar e duplicar no reenvio.
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e) {
    erroTransporte = e;
  }
  try {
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
    if (meta && typeof slug === "string" && slug) await registrarResposta(slug, meta.usuario === credenciaisDoDono()?.user ? DONO : meta.usuario, data);
    if (data.duplicado === true) return NextResponse.json({ ok: true, duplicado: true });
    return NextResponse.json({ ok: true });
  } finally {
    await unlink(abs).catch(() => {});
  }
}
