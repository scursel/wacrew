import type { Metadata } from "next";
import { CabecalhoPagina } from "@/app/components/ui";
import { ConfigView } from "./ConfigView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Configurações" };

export default function ConfigPage() {
  return (
    <>
      <CabecalhoPagina
        variante="barra"
        titulo="Configurações"
        subtitulo={<span className="max-[860px]:hidden">WhatsApp, notificações e atendimento</span>}
      />
      <ConfigView />
    </>
  );
}
