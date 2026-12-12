import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { lerDepartamentos } from "@/lib/equipe/departamentos";
import {
  adicionarRespostas,
  deleteRespostaPronta,
  readRespostasProntas,
  upsertRespostaPronta,
  type RespostaPronta,
} from "@/lib/respostas-prontas";
import { ETIQUETAS_SERVICO, planejarSemadura } from "@/lib/respostas-prontas-pack";
import { setEtiquetasPadrao } from "@/lib/triage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Anexa o nome do departamento (para a lista e o dropdown do compositor). */
async function comNomeDepartamento(itens: RespostaPronta[]): Promise<RespostaPronta[]> {
  if (!itens.some((i) => i.departamentoId)) return itens;
  const deptos = await lerDepartamentos().catch(() => []);
  const porId = new Map(deptos.map((d) => [d.id, d.nome]));
  return itens.map((i) =>
    i.departamentoId ? { ...i, departamentoNome: porId.get(i.departamentoId) ?? undefined } : i,
  );
}

export async function GET() {
  return NextResponse.json(await comNomeDepartamento(await readRespostasProntas()));
}

export async function POST(req: Request) {
  let body: {
    id?: unknown;
    atalho?: unknown;
    titulo?: unknown;
    texto?: unknown;
    departamentoId?: unknown;
    acao?: unknown;
  };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  // Semeadura do pack de autocenter (1 clique): respostas por departamento +
  // etiquetas de serviço padrão. Idempotente: atalho existente é pulado.
  if (body.acao === "semear-pack") {
    try {
      const lista = await readRespostasProntas();
      const deptos = await lerDepartamentos().catch(() => []);
      const { inserir, semDepartamento } = planejarSemadura(lista, deptos, () => randomUUID());
      const itens = inserir.length > 0 ? await adicionarRespostas(inserir) : lista;
      const etiquetasPadrao = await setEtiquetasPadrao(ETIQUETAS_SERVICO);
      return NextResponse.json({
        ok: true,
        itens: await comNomeDepartamento(itens),
        adicionadas: inserir.length,
        semDepartamento,
        etiquetasPadrao,
        aviso: "Revise os textos do pack antes de usar com clientes: horários, condições e formas de pagamento são os da sua loja — ajuste no editar de cada resposta.",
      });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "erro ao semear o pack" }, { status: 400 });
    }
  }

  if (typeof body.atalho !== "string" || typeof body.titulo !== "string" || typeof body.texto !== "string") {
    return NextResponse.json({ error: '"atalho", "titulo" e "texto" são obrigatórios' }, { status: 400 });
  }
  if (typeof body.departamentoId === "string" && body.departamentoId.trim()) {
    const deptos = await lerDepartamentos().catch(() => []);
    if (!deptos.some((d) => d.id === body.departamentoId)) {
      return NextResponse.json({ error: "departamento inválido" }, { status: 400 });
    }
  }
  try {
    const lista = await upsertRespostaPronta({
      id: typeof body.id === "string" ? body.id : undefined,
      atalho: body.atalho,
      titulo: body.titulo,
      texto: body.texto,
      ...(typeof body.departamentoId === "string" || body.departamentoId === null
        ? { departamentoId: body.departamentoId }
        : {}),
    });
    return NextResponse.json({ ok: true, itens: await comNomeDepartamento(lista) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "erro" }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id")?.trim();
  if (!id) {
    return NextResponse.json({ error: "id é obrigatório" }, { status: 400 });
  }
  const itens = await deleteRespostaPronta(id);
  return NextResponse.json({ ok: true, itens: await comNomeDepartamento(itens) });
}
