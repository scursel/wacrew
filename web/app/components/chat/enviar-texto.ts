import type { Pedido, RotasPainel } from "@/lib/rotas-painel";
import { checarSessao } from "../RotasPainel";
import { erroDeEnvio } from "./falhas-envio";

/** Envios manuais exigem confirmação do coletor. Um ticket da fila (202) não confirma entrega. */
export async function enviarTexto(
  rotas: RotasPainel,
  pedido: Pedido,
  idempotencia: string,
  contaEsperada: string,
) {
  const res = checarSessao(await fetch(pedido.url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...pedido.body, idempotencia, contaEsperada }),
  }), rotas);
  const data = await res.json().catch(() => null) as { ok?: boolean; error?: string; slug?: string } | null;
  if (res.status !== 200 || data?.ok !== true || data.error) throw new Error(data?.error || erroDeEnvio(null));
  return data;
}
