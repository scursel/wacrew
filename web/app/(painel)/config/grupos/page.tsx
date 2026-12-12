import type { Metadata } from "next";
import { GestaoGruposView } from "./GestaoGruposView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Conversas acompanhadas" };

export default function GestaoGruposPage() {
  return <GestaoGruposView />;
}
