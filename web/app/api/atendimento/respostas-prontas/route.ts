import { NextResponse } from "next/server";
import { atendenteDoPedido, respostaDeErro } from "@/lib/equipe/acesso";
import { departamentosDe, lerDepartamentos } from "@/lib/equipe/departamentos";
import { filtrarVisiveis, readRespostasProntas } from "@/lib/respostas-prontas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Respostas prontas da equipe: sem departamento (todos veem) ou do departamento dela. */
export async function GET() {
  try {
    const a = await atendenteDoPedido();
    const [itens, deptos] = await Promise.all([readRespostasProntas(), lerDepartamentos().catch(() => [])]);
    const meus = departamentosDe(deptos, a.usuario.login);
    const porId = new Map(deptos.map((d) => [d.id, d.nome]));
    const visiveis = filtrarVisiveis(itens, meus).map((i) =>
      i.departamentoId ? { ...i, departamentoNome: porId.get(i.departamentoId) ?? undefined } : i,
    );
    return NextResponse.json(visiveis);
  } catch (e) {
    return respostaDeErro(e);
  }
}
