import type { Metadata } from "next";
import { EquipeView } from "./EquipeView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Equipe" };

export default function EquipePage() {
  return <EquipeView />;
}
