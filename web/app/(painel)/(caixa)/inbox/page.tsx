import type { Metadata } from "next";
import { CentroVazio } from "@/app/components/caixa/CentroVazio";

export const metadata: Metadata = { title: "Caixa" };

/** Caixa sem conversa aberta: a fila (no layout) e o centro orientando a escolher uma. */
export default function InboxPage() {
  return <CentroVazio />;
}
