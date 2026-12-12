import { NextResponse } from "next/server";
import {
  criarColuna,
  estadoOficina,
  etapaDaColuna,
  excluirColuna,
  moverCartao,
  recolherColuna,
  renomearColuna,
} from "@/lib/kanban";
import { readKanban, writeKanban } from "@/lib/kanban-store";
import { definirEtapaOS } from "@/lib/os";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(await readKanban());
}

interface Acao {
  acao: "mover" | "criar" | "renomear" | "excluir" | "recolher" | "modelo-oficina" | "modelo-livre";
  slug?: string;
  colunaId?: string;
  nome?: string;
  recolhida?: boolean;
}

export async function POST(req: Request) {
  let a: Acao;
  try {
    a = (await req.json()) as Acao;
  } catch {
    return NextResponse.json({ ok: false, error: "corpo inválido" }, { status: 400 });
  }

  let state = await readKanban();
  switch (a.acao) {
case "mover":
      if (!a.slug || !a.colunaId) break;
      state = moverCartao(state, a.slug, a.colunaId);
      // Modelo oficina: mover o cartão É mudar a etapa da OS (e vice-versa via
      // colunaDaEtapa na leitura). No modelo livre, o quadro não toca na OS.
      if (state.modelo === "oficina") {
        const etapa = etapaDaColuna(state, a.colunaId);
        if (etapa) await definirEtapaOS(a.slug, etapa, { por: "@dono" });
      }
      break;
case "modelo-oficina":
      state = estadoOficina(state);
      break;
    case "modelo-livre":
      state = { ...state, modelo: "livre" };
      break;
    case "criar":
      if (!a.nome) break;
      state = criarColuna(state, a.nome);
      break;
    case "renomear":
      if (!a.colunaId || !a.nome) break;
      state = renomearColuna(state, a.colunaId, a.nome);
      break;
    case "excluir":
      if (!a.colunaId) break;
      state = excluirColuna(state, a.colunaId);
      break;
    case "recolher":
      if (!a.colunaId) break;
      state = recolherColuna(state, a.colunaId, a.recolhida ?? true);
      break;
    default:
      return NextResponse.json({ ok: false, error: "ação desconhecida" }, { status: 400 });
  }
  await writeKanban(state);
  return NextResponse.json({ ok: true, state });
}
