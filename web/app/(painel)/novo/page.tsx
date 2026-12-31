import type { Metadata } from "next";
import { NovaConversa } from "./NovaConversa";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Nova conversa" };

/** `?modo=contato` abre direto em Contato (item "Contatos" do menu da conta e do ⌘K). */
export default async function NovoPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const numero = sp.modo === "contato" && typeof sp.numero === "string" && /^\d{8,15}$/.test(sp.numero) ? sp.numero : "";
  const linha = numero && typeof sp.linha === "string" ? sp.linha : undefined;
  return (
    <NovaConversa
      key={`${linha ?? ""}:${numero}`}
      modo={sp.modo === "contato" ? "contato" : "grupo"}
      numeroInicial={numero}
      linhaInicial={linha}
    />
  );
}
