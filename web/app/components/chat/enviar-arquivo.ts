import type { RotasPainel } from "@/lib/rotas-painel";
import { checarSessao } from "../RotasPainel";

export function kindOf(file: File): "image" | "video" | "audio" | "document" {
  if (file.type.startsWith("image/")) return "image";
  if (file.type.startsWith("video/")) return "video";
  if (file.type.startsWith("audio/")) return "audio";
  return "document";
}

/** O compositor e o encaminhamento usam o mesmo formato e as mesmas rotas por perfil e linha. */
export async function enviarArquivo(
  rotas: RotasPainel,
  alvo: NonNullable<ReturnType<RotasPainel["enviarMidia"]>>,
  file: File,
  caption: string,
  quotedId?: string,
  extras?: { idempotencia?: string; contaEsperada?: string },
) {
  const form = new FormData();
  for (const [k, v] of Object.entries(alvo.campos)) form.set(k, v);
  form.set("kind", kindOf(file));
  form.set("file", file);
  if (caption.trim()) form.set("caption", caption.trim());
  if (quotedId) form.set("quotedId", quotedId);
  if (extras?.idempotencia) form.set("idempotencia", extras.idempotencia);
  if (extras?.contaEsperada) form.set("contaEsperada", extras.contaEsperada);
  const res = checarSessao(await fetch(alvo.url, { method: "POST", body: form }), rotas);
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) throw new Error(data.error ?? "falha no envio");
}
