import type { RotasPainel } from "@/lib/rotas-painel";
import { checarSessao } from "../RotasPainel";
import { erroDeEnvio } from "./falhas-envio";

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
  quotedId: string | undefined,
  extras: { idempotencia: string; contaEsperada: string },
) {
  const form = new FormData();
  for (const [k, v] of Object.entries(alvo.campos)) form.set(k, v);
  form.set("kind", kindOf(file));
  form.set("file", file);
  if (caption.trim()) form.set("caption", caption.trim());
  if (quotedId) form.set("quotedId", quotedId);
  form.set("idempotencia", extras.idempotencia);
  form.set("contaEsperada", extras.contaEsperada);
  for (let tentativa = 1; ; tentativa++) {
    const res = checarSessao(await fetch(alvo.url, { method: "POST", body: form }), rotas);
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      anti_flood?: { regra: string; limite: number; atual: number };
    } | null;
    if (res.status === 200 && data?.ok === true && !data.error) return;
    const flood = data?.anti_flood;
    // Vários anexos saem em sequência: o 429 de intervalo prova que nada saiu, então basta esperar a vez.
    if (res.status !== 429 || flood?.regra !== "intervalo" || tentativa === 3) {
      throw new Error(data?.error || erroDeEnvio(null));
    }
    // O coletor arredonda os segundos; +1 cobre a diferença.
    await new Promise((r) => setTimeout(r, (flood.limite - flood.atual + 1) * 1000));
  }
}
